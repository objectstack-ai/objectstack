// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43013] A key written as text that the database would round to another key.
 *
 * SQLite and MySQL compare text with a number column by turning the text into a
 * double, so an id with a fraction or an exponent reaches the row beside the one
 * it names. Measured, over a `bigint` key: `'9007199254740993.0'` reads, changes
 * and deletes row ...992 on SQLite, `'9007199254740993.5'` row ...994 on SQLite
 * and MySQL, and on SQLite the 1024 integers below the smallest 64-bit one all
 * reach the row keyed -9223372036854775808. PostgreSQL refuses each of them with
 * a fault of its own (`22P02`), which left as a 500.
 *
 * The engine refuses such a text where `id` is declared a number, or not
 * declared (`exact-key-comparand.ts` in `@objectstack/objectql`). An `id`
 * declared as text it takes at its word, because `"7e22"` and `"1.0"` may be
 * whole text keys. Nothing an author writes tells the two tables apart, so the
 * column's own type, read from the database's catalog, does:
 *
 * | The key's column | Refused |
 * |:---|:---|
 * | an integer; on SQLite also a decimal declared with no fraction digits | a fraction, an exponent, an integer outside 64 bits |
 * | another number type the database compares as a double (SQLite's other decimals, a float) | a fraction or an exponent no JavaScript number holds; on SQL Server also a text with no letter and no digit, and one with digits that is not a plain number |
 * | PostgreSQL's `numeric` and MySQL's `decimal`, which are exact | no number that is compared; of one that is stored, a fraction longer than the column's scale |
 * | any number column on MySQL, `decimal` included | also a text that is not entirely one number |
 * | an integer or a `bit` on SQL Server | a fraction, an exponent, a text with no letter and no digit |
 * | a `decimal`, `numeric` or `money` on SQL Server | a fraction longer than its scale, an exponent, a text with no letter and no digit, one with digits that is not a plain number |
 * | a `uniqueidentifier` on SQL Server | a text that is not one uuid, a number |
 * | any number column on PostgreSQL, SQL Server and Oracle, compared | also a text that is no number to it; on SQL Server one out of its range |
 * | anything else (text, a uuid elsewhere) | nothing |
 *
 * [#43368] MySQL also reads a text that is no number: as the number it starts
 * with, else as 0. By `'1abc'` it answers row 1, and by `'abc'`, an empty text
 * or a space row 0, which an UPDATE or a DELETE then changes. SQLite matches no row by one, and PostgreSQL refuses it itself.
 *
 * [#44891] SQL Server reads some texts with no letter and no digit as 0: an
 * empty text and spaces over every number type but `decimal`, a bare sign over
 * the integers, `bit` and `money`, any blank and a currency sign over `money`.
 * A `bit` also reads `'true'` and `'false'`, in any case, as the 1 and the 0
 * they name. Measured on SQL Server 2022.
 *
 * [#45354] SQL Server compares a number text in the column's own type. A
 * `decimal`, `numeric` or `money` rounds a fraction longer than its scale:
 * `'1.4'` reached the row keyed 1 of a `decimal(20,0)`, and `'1.504'` the row
 * keyed 1.50 of a `decimal(10,2)`. Zeros at the end of a fraction change
 * nothing, so they are not counted. These types read no exponent, and the
 * integers and `bit` neither that nor a fraction: such a text was a fault that
 * left as a 500, and is refused with the others.
 *
 * Over a `real` a fraction or an exponent is taken as the record answers the key,
 * or with at most six digits, which every `real` tells apart ({@link heldBySingle}).
 *
 * Over a type that rounds (`decimal`, `numeric`, `money`, `float`, `real`) a text
 * with digits that is not a plain number is refused too ({@link isLooseNumber}).
 * An integer or a `bit` answers one as before.
 *
 * [#44967] A key that is WRITTEN is turned into the column's type before it is
 * stored, so it can be rounded where a comparison is exact. PostgreSQL's
 * `numeric(20,0)` and MySQL's `decimal(20,0)` find no row by `'1.4'` and store it
 * as 1. A row is therefore judged by the column's scale too
 * ({@link KeyColumn.stores}). An exponent both read, so `'10e-1'` is stored as the
 * 1 it names. Without strict mode MySQL also stores 0 for a blank lookup.
 *
 * [#45981] Without it MySQL also stores the nearest number the column holds for
 * one out of its range, and 0 for a `null` in a NOT NULL column. Both are refused
 * in a row (`sql-driver-mysql-stored-key.ts`), a number as well as a text. The
 * remedy is often a change of the column, so before a row is refused on MySQL the
 * catalog is asked again where its reading is {@link READING_TRUSTED_MS} old.
 *
 * [#47224, #47313] Without it MySQL also cuts a text to the length of its column.
 * An `id` or a lookup that is too long is refused as strict mode refuses it. So is
 * one that is no member of its `enum` or `set`, which MySQL stores as an empty text or
 * as another member.
 *
 * A column whose type was not read refuses nothing, as before, but for a
 * fixed-read leaf on MySQL, which is not compiled then
 * (`InternalHelpersFacet.fixedReadLeafSubquery`). A host with a
 * catalog of its own ({@link KeyColumnHost.keyCatalog}) is stricter: there a
 * read that fails is thrown.
 *
 * [#46821] PostgreSQL, SQL Server and Oracle fail the statement over a key that is
 * no number, and SQL Server over one out of the column's range. Both are refused
 * before it, where the key is compared: what exactly, by the type of the column, is
 * in `sql-driver-federated-number-key.ts`. A key that is stored is left to the
 * server, whose refusal is traced afterwards.
 *
 * A value in a part of the filter that is marked as the platform's own (a policy) is
 * no caller's mistake, so what #46821 added does not judge it, and the server's fault
 * stands. The mark is on an ancestor of the value, and the compiler hands over the
 * nearest node alone, so {@link primeKeyColumnTypes}, which walks the whole filter,
 * notes the nodes under one ({@link platformNodes}).
 *
 * ## Where it is asked
 *
 * Only for a KEY: `id`, or a field holding a related record's id. Another
 * field's text is a quantity, and rounding is how a database compares one.
 * [#47867] But in a row that is written, every text field over a PostgreSQL column
 * of several bits is judged too.
 *
 *  - A filter is judged as it compiles ({@link assertExactKeyText}), so its
 *    refusal passes the withheld-diagnostic seam with every other one. The
 *    compiler cannot wait for a catalog, so each door first calls
 *    {@link primeKeyColumnTypes}.
 *  - The doors that take ids call {@link assertExactKeys}.
 *  - The doors that store a row call {@link assertExactRowKeys}, which judges its
 *    `id` and every field that holds a related record's id. A number is stored as
 *    it is sent, but for one out of range on MySQL: only a text is judged.
 *
 * ## What it costs
 *
 * A walk of the filter. The catalog is read only for an external object's table
 * that is sent a text of the suspect form, once per table and knex client; on
 * MySQL that is any text that is no number, so an external table keyed by text
 * costs that one read too. On SQL Server it is any text that is no uuid, and a
 * number, and one read more where such a value is to be refused by an older
 * reading (see "A uuid on SQL Server"). [#46821] For a key, it is any text on SQL
 * Server, and any but a plain whole number on Oracle; a value refused
 * by an older reading costs the same one read more on all three. A row that is
 * written reads the catalog for every external table, once per table and knex client:
 * on SQL Server and Oracle that reading is what a refused value is traced by (`sql-driver-federated-value-refusal.ts`).
 * A read that fails, or finds no table, records nothing, so the next statement
 * asks again.
 *
 * ## A uuid kept as bytes
 *
 * [#43139] On MySQL the same reading finds the `BINARY(16)` columns, which hold
 * uuids (`mysql-binary-uuid.ts`). A read has to know them before it presents a
 * row, so on MySQL the catalog is read for every external table, once per table
 * and knex client, whatever the filter holds. A filter on any such column, a
 * key or not, and an id of one, is refused where it is no uuid.
 *
 * ## A uuid on SQL Server
 *
 * [#46598] SQL Server fails the statement over a text it cannot turn into a
 * `uniqueidentifier` (8169), which left as a 500 where MySQL and Oracle refuse
 * the same id with a 400. It cannot be told apart afterwards: the error names
 * neither the value nor the column, so a cast inside a view reads the same, and
 * the transaction it ran in is gone, so nothing can be asked there. It is
 * therefore judged before the statement, by the columns the catalog calls
 * `uniqueidentifier`, a key or not, as MySQL's are.
 *
 * It also reads the first 36 characters of a longer text and drops the rest, so
 * `<uuid>xyz` reached, changed and deleted the row of `<uuid>`. That is a key
 * rounded to another one, and is refused too. What names one uuid whole is
 * taken as before: 8-4-4-4-12 hexadecimal digits, in braces or not, and blanks
 * after them. Undashed digits the server does not read.
 *
 * Nothing is sent when such a value is refused, so no error of the server ever
 * casts doubt on the reading, as it does on that of an instant. A column that was
 * changed to text on the remote system would be refused for as long as the
 * connection pool lives. So the catalog is asked again before a refusal is made
 * from a reading {@link READING_TRUSTED_MS} old or older, whichever reader
 * made it, and the value is refused only if the column still has that type.
 * [#46821] The same holds for a number key on the three dialects of
 * {@link REFUSES_UNREAD}. A
 * caller who repeats a bad value costs one read in that time, however often it is
 * sent.
 *
 * That ends the refusal, and nothing else. Until the datasource is reconnected, a
 * text operator used on the object before the change compares the column as a uuid
 * (`SqlDriver.mssqlGuidColumnsByObject` is filled once), and a refused write is
 * traced by the types read before it.
 *
 * [#43784] `driver-turso`'s remote face compiles its own SQL, so it asks these
 * same functions through a host of its own: {@link KeyColumnHost.keyCatalog}
 * and {@link KeyColumnHost.ownsTableOf} are what differs there.
 *
 * ## A yes/no over a wider bit column
 *
 * [#45794] On PostgreSQL the same reading finds the `bit` columns that hold more
 * than one bit, and the `bit varying` ones. A record shows such a column as a
 * boolean when it is declared so, but a comparison with true or false matches no
 * row of it, and "not true" matches every one. Such a filter is refused. So on
 * PostgreSQL a filter that holds a true or a false reads the catalog too, for an
 * external object. With no reading, the filter is compiled as it is for a `bit(1)`.
 *
 * ## A column read as text
 *
 * [#45994] MySQL's wide `bit` columns are found too, with their width, and on
 * PostgreSQL the columns that are no text. `external-bit-text.ts` says what each
 * is read for. So on PostgreSQL a filter reads the catalog of an external object too,
 * once per table and knex client, where it holds a text.
 *
 * [#47867] So does a write there, and a door that takes ids: the text a field sends to
 * such a column is judged here ({@link assertBitTexts}), because PostgreSQL's own
 * refusal names no column.
 */

import type { Knex } from 'knex';
import { exactNumberOf } from '@objectstack/core';
import { REFERENCE_VALUE_TYPES, filterSubtreeProvenanceOf, isComposedReadableIds, isFixedReadLeaf, isMultiValueField } from '@objectstack/spec/data';
import type { DriverOptions } from '@objectstack/spec/data';
import type { FieldErrorCode } from '@objectstack/spec/api';
import { validationFailure, VALIDATION_FAILED_STATUS } from '@objectstack/types';
import { objectOf } from './builder-object.js';
import { readableIdsLeafObject } from './readable-ids-leaf-object.js';
import { NOT_A_BINARY_UUID, binaryUuidBytes, type BinaryForm } from './mysql-binary-uuid.js';
import { REFUSES_UNREAD, mayBeUnread, mssqlUnread, oracleUnread, postgresUnread, type UnreadByKey } from './sql-driver-federated-number-key.js';
import { federatedColumnTypes, type FederatedColumnType } from './sql-driver-instant-order-federated.js';
import { NUMERIC_SCALAR_TYPES, withheldFilterError } from './sql-driver-top-level.js';
import { changesMissing, isCut, isNoMember, mysqlMembers, mysqlStoredRange, mysqlTextLength, outsideRange, storesNullAsZero, type NullAsZero, type RowWrite, type StoredMembers, type StoredRange, type TextLength } from './sql-driver-mysql-stored-key.js';
import type { SqlDriver } from './sql-driver.js';

/** How a number column compares a text: see the table in the module docblock. */
interface KeyColumn {
  /** Holds integers only, so a fraction or an exponent never names one of its keys. */
  readonly whole: boolean;
  /** The largest integer the column's comparison takes exactly. */
  readonly largest: bigint;
  /** The texts it reads as a number though they are none: {@link MISREADS}. */
  readonly misreads?: (text: string) => boolean;
  /** No spelling of a number is refused: it is compared exactly. */
  readonly exact: boolean;
  /** Takes no text with digits but a plain number: {@link isLooseNumber}. */
  readonly loose?: boolean;
  /** Keeps 32 bits, so fewer digits than a JavaScript number: {@link heldBySingle}. */
  readonly single?: boolean;
  /** Set where a text is read as a decimal of the column's scale: the digits after the point it keeps. It reads no exponent. */
  readonly scale?: number;
  /** Set where storing a text rounds though comparing it does not: the digits after the point the column keeps. */
  readonly stores?: number;
  /** [#45981] Set where a value outside it could be stored as another one. */
  readonly range?: StoredRange;
  /** [#46821] Why the server cannot compare the column with a value. */
  readonly unread?: UnreadByKey;
}

/** The smallest and largest signed, and the largest unsigned, 64-bit integers. */
const SMALLEST = -(2n ** 63n);
const LARGEST_SIGNED = 2n ** 63n - 1n;
const LARGEST_UNSIGNED = 2n ** 64n - 1n;

/** A text that is one number with a fraction or an exponent. */
const FRACTION_OR_EXPONENT = /^\s*([+-]?(?:\d+\.\d*(?:e[+-]?\d+)?|\.\d+(?:e[+-]?\d+)?|\d+e[+-]?\d+))\s*$/i;
/**
 * A text MySQL reads whole, as one number. Only these spaces are skipped: a no-break space before `1` makes it 0.
 * It runs on every text of every filter, so no two digit runs may touch: `\d+\.?\d*` takes minutes on a long one.
 */
const MYSQL_NUMBER = /^[ \t\n\v\f\r]*[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?[ \t\n\v\f\r]*$/i;
const INTEGER = /^\s*[+-]?\d+\s*$/;
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;
/** Not a word, so it is judged; most ids with a letter are left to the server. */
const NO_WORD = /^(?:[dDeE]|\P{L})*(?:\0|$)/u;

/**
 * Whether `text` has digits and is neither a word nor a plain number. Digits
 * outside ASCII are not counted: SQL Server reads none of them as a number.
 */
const isLooseNumber = (text: string): boolean =>
  /\d/.test(text) && !INTEGER.test(text) && !FRACTION_OR_EXPONENT.test(text) && NO_WORD.test(text);

/** By the dialect knex compiles for: the texts a number column reads as a number though they are none. */
const MISREADS: Readonly<Record<string, (text: string) => boolean>> = {
  // `'1x'` is 1, and `'x'` is 0.
  mysql: (text) => !MYSQL_NUMBER.test(text),
  // `''`, `' '` and `'-'` are 0; `'x'` and `'1x'` are faults. It reads up to a NUL.
  mssql: (text) => !LETTER_OR_DIGIT.test(text.split('\0', 1)[0]!),
};

const PG_INTEGER: KeyColumn = { whole: true, largest: LARGEST_SIGNED, exact: false };
const PG_FLOAT: KeyColumn = { ...PG_INTEGER, whole: false };
const SQLITE_INTEGER: KeyColumn = { ...PG_INTEGER, largest: LARGEST_UNSIGNED };
const SQLITE_FRACTION: KeyColumn = { ...SQLITE_INTEGER, whole: false };
const MYSQL_INTEGER: KeyColumn = { ...SQLITE_INTEGER, misreads: MISREADS.mysql };
const MYSQL_FLOAT: KeyColumn = { ...MYSQL_INTEGER, whole: false };
const MYSQL_DECIMAL: KeyColumn = { ...MYSQL_FLOAT, exact: true };
const MSSQL_INTEGER: KeyColumn = { ...PG_INTEGER, misreads: MISREADS.mssql };
const MSSQL_FLOAT: KeyColumn = { ...MSSQL_INTEGER, whole: false, loose: true };
const MSSQL_REAL: KeyColumn = { ...MSSQL_FLOAT, single: true };

/** The integer `text` spells, when it is long enough to pass 64 signed bits. */
function longInteger(text: string): bigint | undefined {
  // 18 digits always fit; shorter text needs no BigInt.
  return text.length < 19 || !INTEGER.test(text) ? undefined : BigInt(text.trim().replace(/^\+/, ''));
}

/** Whether `scale` digits after the point hold `number`, a match of {@link FRACTION_OR_EXPONENT}, unchanged. */
function fitsScale(number: string, scale: number): boolean {
  const [mantissa, exponent = '0'] = number.toLowerCase().split('e') as [string, string?];
  const point = mantissa.indexOf('.');
  const digits = mantissa.replace(/[+-]/, '').replace('.', '');
  let end = digits.length;
  while (digits[end - 1] === '0') end -= 1;
  // Zero has no digit to lose, whatever its exponent.
  if (end === 0) return true;
  const places = point === -1 ? 0 : mantissa.length - 1 - point;
  return places - (digits.length - end) - Number(exponent) <= scale;
}

/** `number`, a match of {@link FRACTION_OR_EXPONENT}, with a digit before its point and no bare point: `.5` as `0.5`, `1.` as `1`. */
const withDigits = (number: string): string =>
  number.replace(/^\+/, '').replace(/^(-?)\./, (_, sign: string) => `${sign}0.`).replace(/\.(?=e|$)/i, '');

/** The smallest magnitude a `float` of SQL Server keeps. A smaller one is refused. */
const SMALLEST_NORMAL = 2 ** -1022;

/** Whether a 32-bit float names `number`: it is the value itself, or spells it in six digits. */
function heldBySingle(number: number): boolean {
  const single = Math.fround(number);
  return single === number || Number(single.toPrecision(6)) === number;
}

const dialectOf = (client: unknown): string => String((client as { dialect?: unknown }).dialect);

/** Whether some number column of `dialect` could misread or round `text`, so its type has to be read. */
function isSuspect(text: unknown, dialect: string): text is string {
  if (typeof text !== 'string') return false;
  if (MISREADS[dialect]?.(text)) return true;
  if (FRACTION_OR_EXPONENT.test(text)) return true;
  // A whole number of SQL Server is judged by the column's range ({@link KeyColumn.unread}).
  if (dialect === 'mssql') return isLooseNumber(text);
  const value = longInteger(text);
  return value !== undefined && (value < SMALLEST || value > LARGEST_SIGNED);
}

/** How long a reading is taken at its word when a value is to be refused by it: on the dialects of {@link REFUSES_UNREAD}, and for a row MySQL is sent. */
export const READING_TRUSTED_MS = 10_000;

/** The texts SQL Server reads whole as one uuid. */
const MSSQL_GUID = /^(?:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|\{[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\})\s*$/i;

/** [#46598] Whether `value` is a text or a number that names no uuid. Another kind of value is not judged. */
const isNoGuid = (value: unknown): boolean =>
  typeof value === 'string' ? !MSSQL_GUID.test(value) : typeof value === 'number' || typeof value === 'bigint';

/** Whether `value` asks for the column types: {@link isSuspect}, and on SQL Server also {@link isNoGuid}. */
const asksForTypes = (value: unknown, dialect: string): boolean => isSuspect(value, dialect) || (dialect === 'mssql' && isNoGuid(value));

/** Whether a text is compared with the column, or stored in it. */
type KeyUse = 'compared' | 'stored';

/** Why comparing `column` with `text`, or storing it there, could name a row `text` does not; `undefined` when it could not. */
function whyRefused(text: unknown, column: KeyColumn, use: KeyUse): string | undefined {
  if (typeof text !== 'string') return undefined;
  if (column.misreads?.(text)) return NOT_A_NUMBER;
  const number = FRACTION_OR_EXPONENT.exec(text)?.[1];
  if (use === 'stored' && number !== undefined && column.stores !== undefined && !fitsScale(number, column.stores)) return ROUNDED;
  if (column.exact) return undefined;
  if (column.loose && isLooseNumber(text)) return NOT_PLAIN;
  if (number !== undefined) {
    if (column.scale !== undefined) return !/e/i.test(number) && fitsScale(number, column.scale) ? undefined : ROUNDED;
    const exact = column.whole ? undefined : exactNumberOf(column.loose ? withDigits(number) : number.replace(/^\+/, ''));
    if (exact === undefined || (column.single && !heldBySingle(exact))) return ROUNDED;
    return column.loose && !column.single && exact !== 0 && Math.abs(exact) < SMALLEST_NORMAL ? ROUNDED : undefined;
  }
  const value = column.whole ? longInteger(text) : undefined;
  return value !== undefined && (value < SMALLEST || value > column.largest) ? ROUNDED : undefined;
}

/** The reason the first of `values` that `column` must not be given is refused for. `platform` says that the platform supplied them. */
function firstRefusal(values: readonly unknown[], column: KeyColumn | undefined, use: KeyUse, dialect: string, platform = false): string | undefined {
  if (column === undefined) return undefined;
  const unread = use === 'compared' && !platform && REFUSES_UNREAD.has(dialect) ? column.unread : undefined;
  for (const value of values) {
    // The types may have been read for another value.
    const why = (isSuspect(value, dialect) ? whyRefused(value, column, use) : undefined) ?? unread?.(value);
    if (why !== undefined) return why;
  }
  return undefined;
}

/** What a column's type says of the values it is compared with; `undefined` when it says nothing. */
type ColumnKind = KeyColumn | 'uuid' | 'bytes' | 'guid' | WideBits | undefined;

/** [#45994] A column of more than one bit. */
export interface WideBits {
  /** MySQL's width, where the driver turns the column's bytes into digits itself. */
  readonly width?: number;
  /** [#47867] How many digits a PostgreSQL column takes, and whether it takes fewer too. Absent where the catalog gives no number. */
  readonly takes?: { readonly digits: number; readonly fewer: boolean };
}

/** The dialects that match a column name in any case, so theirs are kept in lower case too. SQL Server's collation can say otherwise: {@link tableColumns}. */
const ANY_CASE = new Set(['sqlite3', 'mysql', 'mssql']);

/** The columns of a table, under their names as {@link ANY_CASE} keeps them. */
interface KeyColumns {
  /** The number columns. Also every column under its exact spelling, where `undefined` is one that is no number. */
  readonly numbers: ReadonlyMap<string, KeyColumn | undefined>;
  /** MySQL's `BINARY(16)` columns. */
  readonly uuids: ReadonlySet<string>;
  /** MySQL's other `BINARY` and `VARBINARY` columns: bytes the driver presents as they are. */
  readonly bytes: ReadonlySet<string>;
  /** [#46598] SQL Server's `uniqueidentifier` columns, as the catalog spells them. Its driver binds and answers their text itself. */
  readonly guids: ReadonlySet<string>;
  /** [#45794] The `bit` columns of more than one bit of PostgreSQL and MySQL, and PostgreSQL's `bit varying` ones. */
  readonly bits: ReadonlyMap<string, WideBits>;
  /** [#45994] PostgreSQL's columns that are no text, so that `LIKE` cannot read one. */
  readonly noText: ReadonlySet<string>;
  /** [#45981] The columns of MySQL that would take a missing value as 0, and by which statements. */
  readonly nullAsZero: ReadonlyMap<string, NullAsZero>;
  /** [#45981] The columns of MySQL that an INSERT must name: NOT NULL, and with no value of their own. */
  readonly noDefault: ReadonlySet<string>;
  /** [#47224] The length of MySQL's text columns. */
  readonly textLengths: ReadonlyMap<string, TextLength>;
  /** What MySQL's `enum` and `set` columns hold. */
  readonly members: ReadonlyMap<string, StoredMembers>;
  /** When the catalog answered. */
  readonly readAt: number;
}

/** What was read through one knex client. */
interface Readings {
  /** By the table as `getBuilder` addresses it. */
  readonly byTable: Map<string, KeyColumns>;
  /** By object, as its last prime found it: a nested group compiles on a builder that names no table. */
  readonly byObject: Map<string, KeyColumns>;
}

const readingsByClient = new WeakMap<object, Readings>();

/** Runs a catalog read where the knex client has no connection: rows, as knex answers them for the dialect. */
export interface KeyCatalog {
  raw(sql: string, bindings: readonly unknown[]): PromiseLike<unknown>;
}

/** What a catalog read needs from the driver. */
export interface KeyColumnHost {
  getBuilder: SqlDriver['getBuilder'];
  /** The column of a field. Without it any column may be the one a value is compared with, which costs at most a catalog read. */
  readonly remoteColumn?: SqlDriver['remoteColumn'];
  /** The declared fields. Without them any field may hold a key, which costs at most a catalog read. */
  readonly valueShapeFields?: SqlDriver['valueShapeFields'];
  /**
   * Reads the catalog in place of the knex client. A read that fails is thrown
   * to the door, before its statement: this one may go over a network, where it
   * can fail and the statement after it still run.
   */
  readonly keyCatalog?: KeyCatalog;
  /** Whether this driver created the object's table, where the builder cannot tell. Such a table is never judged. */
  ownsTableOf?(object: string): boolean;
}

type AddressedBuilder = Knex.QueryBuilder & { _single?: { table?: unknown; schema?: unknown } };

/** `again` says that a reading is held and a value is about to be refused by it. The readers of SQL Server and Oracle hold one of their own, and ask its age; for the others {@link tableColumns} does. */
type ColumnReader = (
  runner: Pick<Knex, 'raw'>, path: string[], table: Knex.QueryBuilder, options?: DriverOptions, again?: boolean,
) => Promise<Array<[name: string, kind: ColumnKind, nullAsZero?: NullAsZero, noDefault?: boolean, textLength?: TextLength, members?: StoredMembers, noText?: boolean]>>;

/** By the dialect knex compiles for; one that is not listed is not read. */
const COLUMN_READERS: Readonly<Record<string, ColumnReader>> = {
  postgresql: postgresColumns,
  cockroachdb: postgresColumns,
  mysql: mysqlColumns,
  mssql: mssqlColumns,
  oracle: oracleColumns,
  sqlite3: sqliteColumns,
};

/**
 * `to_regclass` resolves the name as the statement does; a domain answers as the
 * type under it, and as that type's modifier. A `numeric` compares every number
 * exactly, and its scale rounds a text that is stored.
 *
 * In a caller's transaction it runs in a savepoint: PostgreSQL gives up a
 * transaction in which a statement failed, and a failed read must not do that.
 */
async function postgresColumns(runner: Pick<Knex, 'raw'>, path: string[]): ReturnType<ColumnReader> {
  const trx = runner as Knex.Transaction;
  return trx.isTransaction ? trx.transaction((savepoint) => readPostgresColumns(savepoint, path)) : readPostgresColumns(runner, path);
}

/** The types `LIKE` reads, by the catalog's names. */
const PG_TEXT = new Set(['text', 'varchar', 'bpchar', 'name', 'citext', 'char']);

async function readPostgresColumns(runner: Pick<Knex, 'raw'>, path: string[]): ReturnType<ColumnReader> {
  const { rows } = (await runner.raw(
    `WITH RECURSIVE col AS (
       SELECT a.attname::text AS name, a.atttypid AS oid, a.atttypmod AS modifier FROM pg_catalog.pg_attribute a
        WHERE a.attrelid = to_regclass(?) AND a.attnum > 0 AND NOT a.attisdropped
       UNION ALL
       SELECT col.name, t.typbasetype, t.typtypmod FROM col JOIN pg_catalog.pg_type t ON t.oid = col.oid WHERE t.typtype = 'd'
     )
     SELECT col.name, t.typname::text AS type, col.modifier FROM col JOIN pg_catalog.pg_type t ON t.oid = col.oid WHERE t.typtype <> 'd'`,
    [path.map((part) => `"${part.replace(/"/g, '""')}"`).join('.')],
  )) as unknown as { rows: Array<{ name: string; type: string; modifier: number | string }> };
  return rows.map(({ name, type, modifier }) => [name, postgresKind(type, Number(modifier)), undefined, undefined, undefined, undefined, !PG_TEXT.has(type)]);
}

function postgresKind(type: string, modifier: number): ColumnKind {
  // The modifier of a `bit` is its width, or -1 where a view does not say.
  // That of a `bit varying` is its limit, or -1 where it has none.
  if (type === 'varbit') return modifier > 0 ? { takes: { digits: modifier, fewer: true } } : {};
  if (type === 'bit' && modifier > 1) return { takes: { digits: modifier, fewer: false } };
  const unread = postgresUnread(type);
  if (unread === undefined) return undefined;
  if (type !== 'numeric') return { ...(type.startsWith('int') ? PG_INTEGER : PG_FLOAT), unread };
  // A `numeric` with no precision (its modifier is -1) rounds nothing. The scale is
  // the low 11 bits, signed since PostgreSQL 15.
  return { ...PG_FLOAT, exact: true, unread, ...(modifier >= 4 && { stores: (((modifier - 4) & 0x7ff) ^ 0x400) - 0x400 }) };
}

/**
 * MySQL compares a `decimal` with a single number text as a decimal, exactly, so
 * `'1.00'` names the key 1.00 and `'1.004'` names none. A list of texts it
 * compares as doubles, plain digits too (#43363). It rounds a text it stores in
 * a column that declares a scale, a `double(20,0)` included.
 */
async function mysqlColumns(runner: Pick<Knex, 'raw'>, path: string[]): Promise<Array<[string, ColumnKind, NullAsZero | undefined, boolean, TextLength | undefined, StoredMembers | undefined]>> {
  const [rows] = (await runner.raw(
    'SELECT c.COLUMN_NAME AS name, c.DATA_TYPE AS type, c.CHARACTER_MAXIMUM_LENGTH AS length, c.CHARACTER_SET_NAME AS charset, c.COLLATION_NAME AS collation, c.NUMERIC_SCALE AS scale, ' +
      'c.COLUMN_TYPE AS declared, c.IS_NULLABLE AS nullable, c.COLUMN_DEFAULT AS preset, c.EXTRA AS extra, ' +
      't.ENGINE AS engine, @@SESSION.sql_mode AS mode, @@SESSION.character_set_connection AS spoken ' +
      'FROM information_schema.COLUMNS c LEFT JOIN information_schema.TABLES t ON t.TABLE_SCHEMA = c.TABLE_SCHEMA AND t.TABLE_NAME = c.TABLE_NAME ' +
      'WHERE c.TABLE_SCHEMA = COALESCE(?, DATABASE()) AND c.TABLE_NAME = ?',
    [path.length > 1 ? path[path.length - 2]! : null, path[path.length - 1]!],
  )) as unknown as [Array<{
    name: string; type: string; length: number | string | null; charset?: string | null; collation?: string | null; scale: number | string | null;
    declared: string; nullable: string; preset: string | null; extra: string; engine: string | null; mode: string; spoken?: string | null;
  }>];
  return rows.map(({ name, type, length, charset, collation, scale, declared, nullable, preset, extra, engine, mode, spoken }) => [
    name, withRange(mysqlKind(type, Number(length), scale, declared), mysqlStoredRange(declared)), nullable === 'NO' ? storesNullAsZero(mode, engine) : undefined,
    nullable === 'NO' && preset === null && !/auto_increment|generated/i.test(extra), mysqlTextLength(type, length, charset, spoken), mysqlMembers(declared, collation),
  ]);
}

const withRange = (kind: ColumnKind, range: StoredRange | undefined): ColumnKind =>
  typeof kind === 'object' && range !== undefined ? { ...kind, range } : kind;

function mysqlKind(type: string, length: number, scale: number | string | null, declared: string): ColumnKind {
  const width = Number(/^bit\((\d+)\)/i.exec(declared)?.[1]);
  if (width > 1) return { width };
  if (/^binary$/i.test(type) && length === 16) return 'uuid';
  if (/^(?:var)?binary$/i.test(type)) return 'bytes';
  if (/^(?:tiny|small|medium|big)?int$/i.test(type)) return MYSQL_INTEGER;
  const kind = /^(?:float|double)$/i.test(type) ? MYSQL_FLOAT : /^decimal$/i.test(type) ? MYSQL_DECIMAL : undefined;
  // A `float` or `double` with no scale of its own answers NULL.
  return kind === undefined || scale == null ? kind : { ...kind, stores: Number(scale) };
}

/**
 * The reading `sql-driver-instant-order-federated.ts` makes and holds: SQL Server
 * describes what `SELECT *` over the table answers, so a view and a synonym are
 * read like a table. `sys.columns` lists no column of a synonym.
 */
async function mssqlColumns(_runner: Pick<Knex, 'raw'>, _path: string[], table: Knex.QueryBuilder, options?: DriverOptions, again?: boolean): Promise<Array<[string, ColumnKind]>> {
  const types = await federatedColumnTypes(table, 'mssql', options, again ? READING_TRUSTED_MS : undefined);
  return [...types].map(([name, type]) => [name, mssqlKind(type)]);
}

function mssqlKind(type: FederatedColumnType): KeyColumn | 'guid' | undefined {
  const { name, digits } = type;
  if (name === 'uniqueidentifier') return 'guid';
  const unread = mssqlUnread(type);
  if (/^(?:(?:tiny|small|big)?int|bit)$/.test(name)) return { ...MSSQL_INTEGER, unread };
  if (name === 'float') return { ...MSSQL_FLOAT, unread };
  if (name === 'real') return { ...MSSQL_REAL, unread };
  return /^(?:decimal|numeric|(?:small)?money)$/.test(name) ? { ...MSSQL_FLOAT, scale: digits, unread } : undefined;
}

/** [#46821] The reading {@link mssqlColumns} describes, of Oracle: it compares every number exactly, and refuses a text that is none. */
async function oracleColumns(_runner: Pick<Knex, 'raw'>, _path: string[], table: Knex.QueryBuilder, options?: DriverOptions, again?: boolean): Promise<Array<[string, ColumnKind]>> {
  const types = await federatedColumnTypes(table, 'oracle', options, again ? READING_TRUSTED_MS : undefined);
  return [...types].map(([name, type]) => {
    const unread = oracleUnread(type);
    return [name, unread && { whole: false, largest: LARGEST_SIGNED, exact: true, unread }];
  });
}

/** SQLite compares by the affinity its rules read from the declared type (https://sqlite.org/datatype3.html, 3.1). */
async function sqliteColumns(runner: Pick<Knex, 'raw'>, path: string[]): Promise<Array<[string, ColumnKind]>> {
  const rows = (await runner.raw('SELECT name, type FROM pragma_table_info(?, ?)', [
    path[path.length - 1]!, path.length > 1 ? path[path.length - 2]! : 'main',
  ])) as unknown as Array<{ name: string; type: string | null }>;
  return rows.map(({ name, type }) => [name, sqliteKind(type ?? '')]);
}

function sqliteKind(type: string): KeyColumn | undefined {
  if (/int/i.test(type)) return SQLITE_INTEGER;
  if (type === '' || /char|clob|text|blob/i.test(type)) return undefined;
  return /^\s*(?:decimal|numeric)\s*\(\s*\d+\s*(?:,\s*0\s*)?\)\s*$/i.test(type) ? SQLITE_INTEGER : SQLITE_FRACTION;
}

/**
 * The columns of `object` a text is judged against, read once per table and knex
 * client; `undefined` for a managed object, and when no reading was made.
 * [#46598] `refuses` says whether a value this door holds is refused by the
 * columns it is handed: on the dialects of {@link REFUSES_UNREAD}, and in a row for MySQL.
 */
async function keyColumnsOf(
  host: KeyColumnHost,
  object: string,
  options?: DriverOptions,
  refuses?: (columns: KeyColumns) => boolean,
): Promise<KeyColumns | undefined> {
  // No options: the root client is the cache's key, as the compile site reads it.
  const builder = host.getBuilder(object) as Knex.QueryBuilder;
  const { client } = builder;
  let readings = readingsByClient.get(client);
  if (readings === undefined) readingsByClient.set(client, (readings = { byTable: new Map(), byObject: new Map() }));
  // [#43599] `getBuilder` names the object on an external one's builder alone. No
  // other is judged, and a generated id may start like a number: `3e7bkOF7gXbUhJyA`.
  // On MySQL most filters carry a text that is no number.
  const judged = objectOf(builder) !== undefined && !host.ownsTableOf?.(object);
  const columns = judged ? await tableColumns(host, builder, readings.byTable, options, refuses) : undefined;
  if (columns === undefined) readings.byObject.delete(object);
  else readings.byObject.set(object, columns);
  return columns;
}

async function tableColumns(
  host: KeyColumnHost,
  builder: Knex.QueryBuilder,
  byTable: Map<string, KeyColumns>,
  options?: DriverOptions,
  refuses?: (columns: KeyColumns) => boolean,
): Promise<KeyColumns | undefined> {
  const { client } = builder;
  const { table, schema } = (builder as AddressedBuilder)._single ?? {};
  const dialect = dialectOf(client);
  const read = COLUMN_READERS[dialect];
  if (typeof table !== 'string' || read === undefined) return undefined;
  // `remoteName` may spell its schema (`sales.orders`), which knex splits in the statement.
  const path = [...(typeof schema === 'string' ? [schema] : []), ...table.split('.')];
  const key = JSON.stringify(path);
  const held = byTable.get(key);
  if (held !== undefined && !refuses?.(held)) return held;
  // [#45981] A reading that is held here alone is asked its age here.
  if (held !== undefined && dialect !== 'mssql' && dialect !== 'oracle' && Date.now() - held.readAt < READING_TRUSTED_MS) return held;
  try {
    // On the caller's own connection inside its transaction: a second one could
    // wait on a pool the transaction holds.
    const rows = await read((host.keyCatalog ?? options?.transaction ?? client) as Pick<Knex, 'raw'>, path, builder, options, held !== undefined);
    if (rows.length === 0) return held;
    const numbers = new Map<string, KeyColumn | undefined>();
    const uuids = new Set<string>();
    const bytes = new Set<string>();
    const guids = new Set<string>();
    const bits = new Map<string, WideBits>();
    const noText = new Set<string>();
    const nullAsZero = new Map<string, NullAsZero>();
    const noDefault = new Set<string>();
    const textLengths = new Map<string, TextLength>();
    const members = new Map<string, StoredMembers>();
    for (const [spelled, kind, takesNull, needsValue, textLength, held, isNoText] of rows) {
      const name = ANY_CASE.has(dialect) ? spelled.toLowerCase() : spelled;
      if (takesNull) nullAsZero.set(name, takesNull);
      if (needsValue) noDefault.add(name);
      if (textLength !== undefined) textLengths.set(name, textLength);
      if (held !== undefined) members.set(name, held);
      if (isNoText) noText.add(name);
      if (kind === 'uuid') uuids.add(name);
      else if (kind === 'bytes') bytes.add(name);
      else if (kind === 'guid') guids.add(spelled);
      else if (isWideBits(kind)) bits.set(name, kind);
      else if (kind !== undefined) numbers.set(name, kind);
    }
    // On PostgreSQL, and under a case-sensitive collation of SQL Server, a text `id`
    // may stand beside a number `ID`: each is judged by its own type under its exact
    // spelling, any other spelling by the fold.
    for (const [spelled, kind] of rows) if (kind !== 'uuid') numbers.set(spelled, typeof kind === 'string' || isWideBits(kind) ? undefined : kind);
    const columns: KeyColumns = { numbers, uuids, bytes, guids, bits, noText, nullAsZero, noDefault, textLengths, members, readAt: Date.now() };
    byTable.set(key, columns);
    // [#46598] The instant order and the instant filter make this reading too, so
    // it can be hours old here: asked once more as a held one, with the age limit.
    return held === undefined && refuses?.(columns) ? await tableColumns(host, builder, byTable, options, refuses) : columns;
  } catch (err) {
    // A concurrent request may have read the table meanwhile. Its reading stands:
    // answering none would take it from that request before its filter compiles.
    const reading = byTable.get(key);
    if (reading === undefined && host.keyCatalog !== undefined) throw err;
    return reading;
  }
}

function kindOf(columns: KeyColumns | undefined, column: string): KeyColumn | undefined {
  return columns?.numbers.get(columns.numbers.has(column) ? column : column.toLowerCase());
}

/** {@link kindOf}, where a joined statement may qualify `column` by its table. */
const keyKindOf = (columns: KeyColumns | undefined, column: string): KeyColumn | undefined =>
  kindOf(columns, column) ?? kindOf(columns, unqualified(column));

/** [#46598] Whether `column` is one of {@link KeyColumns.guids}: under its exact spelling where the table has it, in any case otherwise. */
function isGuidColumn(columns: KeyColumns | undefined, column: string): boolean {
  if (columns === undefined || columns.guids.size === 0) return false;
  if (columns.numbers.has(column)) return columns.guids.has(column);
  return [...columns.guids].some((name) => name.toLowerCase() === column.toLowerCase());
}

/** [#46598] Whether one of `values`, sent for `column`, is refused because it is one of {@link KeyColumns.guids}. */
const refusesGuid = (columns: KeyColumns | undefined, column: string, values: readonly unknown[]): boolean =>
  isGuidColumn(columns, column) && values.some(isNoGuid);

/** A column as a joined statement spells it, without its table. */
const unqualified = (column: string): string => column.slice(column.lastIndexOf('.') + 1);

/**
 * [#43139] The `BINARY(16)` columns of `object` in lower case, as its last prime
 * read them; `undefined` where it has none. Read by `formatOutput` for each row,
 * so it is one lookup.
 */
export function binaryUuidColumns(client: object, object: string): ReadonlySet<string> | undefined {
  const uuids = readingsByClient.get(client)?.byObject.get(object)?.uuids;
  return uuids !== undefined && uuids.size > 0 ? uuids : undefined;
}

/** [#43139] Whether the last prime of `object`, an external one, read its columns. */
export function keyColumnsWereRead(client: object, object: string): boolean {
  return readingsByClient.get(client)?.byObject.has(object) === true;
}

/** [#43139] Whether `column` of `object`, as the statement names it, is one of its {@link binaryUuidColumns}. */
export function isBinaryUuidColumn(client: object, object: string, column: string): boolean {
  const uuids = binaryUuidColumns(client, object);
  return uuids !== undefined && (uuids.has(column.toLowerCase()) || uuids.has(unqualified(column).toLowerCase()));
}

/** [#44884] What the last prime of `object` says `column` holds: a uuid as its 16 bytes, other bytes, or neither. */
export function binaryFormOf(client: object, object: string, column: string): BinaryForm {
  if (isBinaryUuidColumn(client, object, column)) return 'uuid';
  const bytes = readingsByClient.get(client)?.byObject.get(object)?.bytes;
  return bytes !== undefined && (bytes.has(column.toLowerCase()) || bytes.has(unqualified(column).toLowerCase())) ? 'bytes' : undefined;
}

/** [#45994] The {@link KeyColumns.bits} of `object`, as its last prime read them; `undefined` where it has none. MySQL's are in lower case. */
export function wideBitColumns(client: object, object: string): ReadonlyMap<string, WideBits> | undefined {
  const bits = readingsByClient.get(client)?.byObject.get(object)?.bits;
  return bits !== undefined && bits.size > 0 ? bits : undefined;
}

/** [#45794] What `column` of `object`, as the statement names it, holds where it is one of its {@link wideBitColumns}. */
export function wideBitsOf(client: object, object: string, column: string): WideBits | undefined {
  const bits = wideBitColumns(client, object);
  if (bits === undefined) return undefined;
  const any = ANY_CASE.has(dialectOf(client));
  const name = [column, unqualified(column)].map((spelled) => (any ? spelled.toLowerCase() : spelled)).find((spelled) => bits.has(spelled));
  return name === undefined ? undefined : bits.get(name);
}

/** [#45994] Whether `column` of `object`, as the statement names it, is one of its {@link KeyColumns.noText}, as its last prime read them. */
export function isNoTextColumn(client: object, object: string, column: string): boolean {
  const noText = readingsByClient.get(client)?.byObject.get(object)?.noText;
  return noText !== undefined && (noText.has(column) || noText.has(unqualified(column)));
}

/** [#45981] Whether an INSERT into `object`, an external one, must name `column`, as its last prime read it. */
export function needsWrittenValue(client: object, object: string, column: string): boolean {
  return readingsByClient.get(client)?.byObject.get(object)?.noDefault.has(column.toLowerCase()) === true;
}

/** Whether `value` can be compared with a uuid column: nothing, or what {@link binaryUuidBytes} reads. */
const namesUuid = (value: unknown): boolean => value === null || value === undefined || binaryUuidBytes(value) !== undefined;

/** A value that asks for the types of its object, with the field it is compared with, if any. */
interface Suspect { readonly field: string | undefined; readonly value: unknown; readonly platform: boolean }
type Suspects = Map<string, Suspect[]>;

/** The suspects of `object`, which asks for its types from here on. */
function suspectsOf(out: Suspects, object: string): Suspect[] {
  const held = out.get(object) ?? [];
  out.set(object, held);
  return held;
}

/** [#46821] The nodes of a filter that stand under the platform's mark: see the module docblock. */
const platformNodes = new WeakSet<object>();

/** Whether `field` of `object` holds a record's key: its own, or a related record's. */
const holdsKey = (shapes: SqlDriver['valueShapeFields'] | undefined, object: string, field: string | undefined): boolean =>
  shapes === undefined || field === 'id' || (field !== undefined && REFERENCE_VALUE_TYPES.has(String(shapes[object]?.[field]?.type ?? '')));

/**
 * Add to `out` the object each suspect text in `node` is compared under, with
 * the `field` whose value `node` is; `object` until a `ReadableIds` scope names its own. On MySQL such an object is added
 * for its uuid columns too, whatever its scope holds. [#45794] On PostgreSQL a
 * true or a false that is compared adds it as a suspect text does; the flag of
 * `$null` and of `$exists` is no value of the column, and adds nothing.
 * [#46821] A value a number key could refuse is added for a key alone, and not under
 * the platform's mark, which `platform` says of the node's ancestors.
 * [#45994] On PostgreSQL every text adds the object, and no suspect.
 */
function collectSuspectObjects(
  node: unknown, object: string, dialect: string, out: Suspects, shapes: KeyColumnHost['valueShapeFields'], field?: string, platform = false,
): void {
  if (node !== null && typeof node === 'object') {
    const mark = filterSubtreeProvenanceOf(node);
    if (mark !== null) platform = mark === 'policy';
    if (platform) platformNodes.add(node);
  }
  if (typeof node === 'string' && dialect === 'postgresql') suspectsOf(out, object);
  if (
    asksForTypes(node, dialect) || (typeof node === 'boolean' && dialect === 'postgresql') ||
    (!platform && mayBeUnread(node, dialect) && holdsKey(shapes, object, field))
  ) {
    suspectsOf(out, object).push({ field, value: node, platform });
    return;
  }
  // Its texts are the arguments of a fixed statement, compared with no column of `object`.
  if (isFixedReadLeaf(node)) return;
  if (isComposedReadableIds(node)) {
    if (dialect === 'mysql') suspectsOf(out, readableIdsLeafObject(node));
    collectSuspectObjects(node.scope, readableIdsLeafObject(node), dialect, out, shapes, undefined, platform);
    return;
  }
  if (Array.isArray(node)) {
    for (const member of node) collectSuspectObjects(member, object, dialect, out, shapes, field, platform);
    return;
  }
  if (node === null || typeof node !== 'object') return;
  const proto = Object.getPrototypeOf(node);
  if (proto !== Object.prototype && proto !== null) return;
  for (const [key, value] of Object.entries(node)) {
    if (typeof value === 'boolean' && key.startsWith('$') && !COMPARISONS.has(key)) continue;
    // The text of a pattern operator is compared with no column.
    const compared = !key.startsWith('$') ? key : typeof value === 'string' && !COMPARISONS.has(key) ? undefined : field;
    collectSuspectObjects(value, object, dialect, out, shapes, compared, platform);
  }
}

/**
 * Read the column types {@link assertExactKeyText} will ask for as `where`
 * compiles. Called by every door that compiles one, beside its other catalog
 * primes; a `where` with no suspect value reads nothing, but on MySQL, where a
 * read also asks which columns hold uuids, and on PostgreSQL for a true, a false or a text.
 */
export async function primeKeyColumnTypes(
  host: KeyColumnHost,
  object: string,
  where: unknown,
  options?: DriverOptions,
): Promise<void> {
  const suspects: Suspects = new Map();
  const builder = host.getBuilder(object) as Knex.QueryBuilder;
  const dialect = dialectOf(builder.client);
  if (dialect === 'mysql' && objectOf(builder) !== undefined) suspectsOf(suspects, object);
  collectSuspectObjects(where, object, dialect, suspects, host.valueShapeFields);
  for (const [target, values] of suspects) {
    const refuses = (columns: KeyColumns): boolean => {
      if (!REFUSES_UNREAD.has(dialect)) return false;
      // A host that cannot tell a field's column asks again for any uuid one.
      if (host.remoteColumn === undefined) return columns.guids.size > 0;
      return values.some(({ field, value, platform }) => {
        if (field === undefined) return false;
        const column = host.remoteColumn!(target, field, field);
        return [column, unqualified(column)].some((name) => refusesGuid(columns, name, [value]))
          || (holdsKey(host.valueShapeFields, target, field) && firstRefusal([value], keyKindOf(columns, column), 'compared', dialect, platform) !== undefined);
      });
    };
    await keyColumnsOf(host, target, options, refuses);
  }
}

/** The operators that compare the column with the value; a pattern operator matches text. */
const COMPARISONS = new Set(['=', '$eq', '$ne', '$in', '$nin', '$gt', '$gte', '$lt', '$lte', '$between']);

const ROUNDED =
  'is a number with a fraction, an exponent or more digits than the key can hold. ' +
  'The database would round it, so it could reach another record.';
const NOT_A_NUMBER =
  'is empty, or is not a number, and the key is a number in the database. ' +
  'The database would read it as the number it starts with, or as 0, so it could reach another record.';
const NOT_A_GUID =
  'is not a uuid. The column is a uniqueidentifier in the database, and only uuid text ' +
  '(8-4-4-4-12 hexadecimal digits, the form the column reads back as) can be compared with it or stored in it.';
/** [#45981] Worded as the refusal of a value the server itself found out of range (`sql-driver-value-refusal.ts`). */
const OUT_OF_RANGE = 'is outside the range its database column can store.';
/** [#47224] Worded as the refusal MySQL's strict mode is answered with. */
const TOO_LONG = 'is longer than its database column can store.';
/** Worded as the refusal of a value the server itself found to be no member. */
const NOT_STORED = 'is not a value its database column can store.';
const CANNOT_BE_NULL = 'is required: its database column takes no null, and the database would store 0 or an empty value in its place.';
const NOT_PLAIN = 'is not a plain number, and the key is a number in the database.';
const REMEDY = 'Send the key as a string of its digits, the way the record answers it.';
const RELATED_REMEDY = "Send the related record's key as a string of its digits, the way that record answers it, or null for no related record.";
/** Of a key that is the organization of the call: no other one would be right. */
const ORGANIZATION_REMEDY = "It is the organization this call is made for, so no other key is right: change the type of its database column to one that holds an organization's id.";

/** [#45794] Why a true or a false is not compared with a column of {@link KeyColumns.bits}, and what to do. */
const MORE_THAN_ONE_BIT =
  'its column can hold more than one bit, so the database would find no record by true or false. ' +
  'Declare the field as text, or point it at a bit(1) or a boolean column. The filter was NOT applied.';

/** What {@link assertExactKeyText} reads from the driver. */
export interface KeyTextFilterHost {
  /** Absent on a host whose dialect has no `bit` column. */
  readonly booleanFields?: SqlDriver['booleanFields'];
  readonly knex: SqlDriver['knex'];
  readonly managedObjectFields: SqlDriver['managedObjectFields'];
  readonly valueShapeFields: SqlDriver['valueShapeFields'];
}

/**
 * Refuse (`INVALID_FILTER` / 400) a comparison of a key of `object`, an external
 * object, with a text its column would round or misread, [#46821] or with a value it
 * cannot be compared with, unless the platform supplied that; and of any uuid column
 * of MySQL (kept as bytes) or of SQL Server with a value that is no uuid. [#45794] And, on PostgreSQL, of a
 * declared boolean over a wider bit column with true or false. `column` is the
 * field's column, as the statement names it.
 */
export function assertExactKeyText(
  host: KeyTextFilterHost,
  object: string | null,
  field: string,
  column: string,
  operator: string,
  value: unknown,
  subtree: unknown,
): void {
  if (object === null || !COMPARISONS.has(operator)) return;
  const members = Array.isArray(value) ? value : [value];
  if (isBinaryUuidColumn(host.knex.client, object, column)) {
    if (members.every(namesUuid)) return;
    throw withheldFilterError(
      `This filter compares a uuid column with a value that ${NOT_A_BINARY_UUID} The filter was NOT applied. ` +
        'The field is withheld from the message; the full diagnostic is in the server log.',
      `"${field}" is compared with a value that ${NOT_A_BINARY_UUID} The filter was NOT applied.`,
      subtree,
    );
  }
  const dialect = dialectOf(host.knex.client);
  if (
    dialect === 'postgresql' && members.some((member) => typeof member === 'boolean') &&
    host.booleanFields?.[object]?.includes(field) && wideBitsOf(host.knex.client, object, column) !== undefined
  ) {
    throw withheldFilterError(
      `This filter compares a boolean field with true or false, but ${MORE_THAN_ONE_BIT} ` +
        'The field is withheld from the message; the full diagnostic is in the server log.',
      `"${field}" is a boolean and is compared with true or false, but ${MORE_THAN_ONE_BIT}`,
      subtree,
    );
  }
  if (!members.some((member) => asksForTypes(member, dialect) || mayBeUnread(member, dialect))) return;
  const columns = readingsByClient.get(host.knex.client)?.byObject.get(object);
  if (refusesGuid(columns, column, members) || refusesGuid(columns, unqualified(column), members)) {
    throw withheldFilterError(
      `This filter compares a uuid column with a value that ${NOT_A_GUID} The filter was NOT applied. ` +
        'The field is withheld from the message; the full diagnostic is in the server log.',
      `"${field}" is compared with a value that ${NOT_A_GUID} The filter was NOT applied.`,
      subtree,
    );
  }
  if (host.managedObjectFields.has(object)) return;
  if (!holdsKey(host.valueShapeFields, object, field)) return;
  // A true or a false of a field declared a boolean is bound as the column's own type spells it.
  const judged = host.booleanFields?.[object]?.includes(field) ? members.filter((member) => typeof member !== 'boolean') : members;
  const platform = subtree !== null && typeof subtree === 'object' && platformNodes.has(subtree);
  const why = firstRefusal(judged, keyKindOf(columns, column), 'compared', dialect, platform);
  if (why === undefined) return;
  throw withheldFilterError(
    `This filter compares a record's key with a value that ${why} ${REMEDY} The filter was NOT applied. ` +
      'The field is withheld from the message; the full diagnostic is in the server log.',
    `"${field}" names a record, and it is compared with a value that ${why} ${REMEDY} The filter was NOT applied.`,
    subtree,
  );
}

/** What the doors that write, or that take ids, read from the driver. */
type KeyDoorHost = KeyColumnHost & {
  remoteColumn: SqlDriver['remoteColumn'];
  readonly physicalTableByObject: SqlDriver['physicalTableByObject'];
  /** Says which organization a new row is stamped with. Without it a refusal speaks to the caller. */
  injectTenantOnInsert?: SqlDriver['injectTenantOnInsert'];
};

/**
 * Refuse (`VALIDATION_FAILED` / 400, naming `id`) a door that was handed the
 * keys `ids` of `object`, when the key column would round or misread one, or
 * holds uuids as bytes and one is no uuid. Asked before the statement, so nothing was written.
 */
export async function assertExactKeys(host: KeyDoorHost, object: string, ids: readonly unknown[], options?: DriverOptions): Promise<void> {
  await assertExactValues(host, object, [['id', ids]], 'compared', options);
}

/**
 * [#44967] {@link assertExactKeys} for `rows` a door is about to store: their
 * `id`, and every field that holds a related record's id, judged as its own
 * column stores it. One refused row refuses the batch. `null` is no key, and
 * passes, but where MySQL would store 0 for it ([#45981]). A field a row does
 * not name passes too, but where the row is inserted and MySQL would store 0 for
 * that as well. A row's own `id` is left to the database there. `write` says which
 * statement the door sends, since MySQL refuses some of them itself.
 * An insert is judged once its organization is stamped (`injectTenantOnInsert`).
 * [#47867] On PostgreSQL so is every text field over a column of several bits.
 */
export async function assertExactRowKeys(
  host: KeyDoorHost & { readonly valueShapeFields: SqlDriver['valueShapeFields'] },
  object: string,
  rows: readonly unknown[],
  options?: DriverOptions,
  write: RowWrite = 'updateOne',
): Promise<void> {
  const shapes = host.valueShapeFields[object] ?? {};
  const related = Object.keys(shapes).filter((field) => field !== 'id' && REFERENCE_VALUE_TYPES.has(String(shapes[field]?.type)));
  const sent = ['id', ...related].map((field): [string, unknown[]] => [field, rows.map((row) => (row as Record<string, unknown> | null | undefined)?.[field])]);
  await assertExactValues(host, object, sent, 'stored', options, write);
  await assertBitTexts(host, object, rows, options);
}

/**
 * [#47867] Refuse a row that sends a PostgreSQL column of several bits anything but
 * as many 0s and 1s as it takes, naming the field: what `writtenBits` does on MySQL.
 * A field declared a yes/no or a number is left to the database, as there.
 */
async function assertBitTexts(
  host: KeyDoorHost & { readonly valueShapeFields: SqlDriver['valueShapeFields'] },
  object: string,
  rows: readonly unknown[],
  options?: DriverOptions,
): Promise<void> {
  const { client } = host.getBuilder(object) as Knex.QueryBuilder;
  if (dialectOf(client) !== 'postgresql' || host.physicalTableByObject[object] === undefined || host.ownsTableOf?.(object)) return;
  const findings = (columns: KeyColumns | undefined): KeyFinding[] => {
    if (columns === undefined || columns.bits.size === 0) return [];
    const found = new Map<string, KeyFinding>();
    for (const row of rows) {
      for (const [field, value] of Object.entries((row ?? {}) as Record<string, unknown>)) {
        if (value === null || value === undefined || value instanceof Uint8Array || found.has(field)) continue;
        const type = String(host.valueShapeFields[object]?.[field]?.type ?? '');
        if (type === 'boolean' || type === 'toggle' || NUMERIC_SCALAR_TYPES.has(type)) continue;
        const bits = columns.bits.get(unqualified(host.remoteColumn(object, field, field)));
        if (bits === undefined || takesBits(bits, value)) continue;
        const { digits, fewer } = bits.takes ?? {};
        found.set(field, {
          field, code: 'invalid_format',
          message: `${field} is not ${digits === undefined ? 'a text of binary digits' : `${fewer ? 'at most ' : ''}${digits} binary digits`}. ` +
            'Its database column holds bits, and it is written the way it reads: as a text of 0s and 1s.',
        });
      }
    }
    return [...found.values()];
  };
  // A refusal reads an old reading again first: the column may have been changed since.
  const refused = findings(await keyColumnsOf(host, object, options, (held) => findings(held).length > 0));
  if (refused.length > 0) throw keyRefusal(object, refused);
}

/** Whether `value` is a text a PostgreSQL column of these bits stores as it is written. */
export function takesBits({ takes }: WideBits, value: unknown): boolean {
  return typeof value === 'string' && /^[01]*$/.test(value)
    && (takes === undefined || value.length === takes.digits || (takes.fewer && value.length < takes.digits));
}

/** Judge the values `sent` for each field against that field's column, and refuse every field that has one it must not be given. */
async function assertExactValues(
  host: KeyDoorHost,
  object: string,
  sent: ReadonlyArray<readonly [field: string, values: readonly unknown[]]>,
  use: KeyUse,
  options?: DriverOptions,
  write: RowWrite = 'updateOne',
): Promise<void> {
  // Filled by `registerExternalObject` alone, so a name in it is an external object,
  // but for a host that registers its own tables there too.
  if (host.physicalTableByObject[object] === undefined || host.ownsTableOf?.(object)) return;
  const dialect = dialectOf((host.getBuilder(object) as Knex.QueryBuilder).client);
  // [#46598] Read before the write, because a refused one can ask nothing any more.
  if (dialect === 'oracle' && use === 'stored') await federatedColumnTypes(host.getBuilder(object) as Knex.QueryBuilder, dialect, options);
  const reads = dialect === 'mysql' || dialect === 'postgresql' || (dialect === 'mssql' && use === 'stored');
  if (!reads && !sent.some(([, values]) => values.some((value) => asksForTypes(value, dialect) || (use === 'compared' && mayBeUnread(value, dialect))))) return;
  const judged = (columns: KeyColumns | undefined): KeyFinding[] => findingsOf(host, object, sent, use, dialect, columns, write, options);
  // [#45981] A refusal of a row on MySQL says to change the column, so it ends once that is done.
  // [#47867] Nor is a key a bits column does not hold answered as no row by an old reading.
  const columns = await keyColumnsOf(host, object, options, (held) =>
    (use === 'compared' && dialect === 'postgresql' && findsNoBits(host, object, sent, held)) ||
    (REFUSES_UNREAD.has(dialect) || (dialect === 'mysql' && use === 'stored')) && judged(held).length > 0);
  const findings = judged(columns);
  if (findings.length > 0) throw keyRefusal(object, findings);
}

/** [#47867] Whether a text of `sent` is compared with a bits column of `columns` that does not hold it. */
function findsNoBits(host: KeyDoorHost, object: string, sent: ReadonlyArray<readonly [field: string, values: readonly unknown[]]>, columns: KeyColumns): boolean {
  return columns.bits.size > 0 && sent.some(([field, values]) => {
    const bits = columns.bits.get(unqualified(host.remoteColumn(object, field, field)));
    return bits !== undefined && values.some((value) => typeof value === 'string' && !takesBits(bits, value));
  });
}

/** What of `sent` is refused by `columns`, at most once a field. */
function findingsOf(
  host: KeyDoorHost,
  object: string,
  sent: ReadonlyArray<readonly [field: string, values: readonly unknown[]]>,
  use: KeyUse,
  dialect: string,
  columns: KeyColumns | undefined,
  write: RowWrite,
  options?: DriverOptions,
): KeyFinding[] {
  const findings: KeyFinding[] = [];
  const stamped: Record<string, unknown> = {};
  if (use === 'stored') host.injectTenantOnInsert?.(object, stamped, options);
  for (const [field, values] of sent) {
    const column = host.remoteColumn(object, field, field);
    // [#45981] Whatever the column holds: a uuid would be sixteen zero bytes, and a text empty.
    const stores = use === 'stored' ? columns?.nullAsZero.get(column.toLowerCase()) : undefined;
    const omits = field !== 'id' && columns?.noDefault.has(column.toLowerCase()) === true;
    if (values.some((value) => value === null ? changesMissing(stores, write, true) : value === undefined && omits && changesMissing(stores, write, false))) {
      findings.push({ field, code: 'required', message: `${field} ${CANNOT_BE_NULL}` });
      continue;
    }
    // A related uuid is judged where the row is formatted (`writtenUuidBytes`).
    if (field === 'id' && columns?.uuids.has(column.toLowerCase())) {
      if (!values.every(namesUuid)) findings.push({ field, code: 'invalid_format', message: `id ${NOT_A_BINARY_UUID}` });
      continue;
    }
    if (isGuidColumn(columns, column)) {
      if (values.some(isNoGuid)) findings.push({ field, code: 'invalid_format', message: `${field} ${NOT_A_GUID}` });
      continue;
    }
    const length = use === 'stored' && !columns?.uuids.has(column.toLowerCase()) ? columns?.textLengths.get(column.toLowerCase()) : undefined;
    const shape = host.valueShapeFields?.[object]?.[field];
    const json = shape !== undefined && isMultiValueField(shape);
    if (length !== undefined && values.some((value) => isCut(value, length, json))) {
      findings.push({ field, code: 'max_length', message: `${field} ${TOO_LONG}` });
      continue;
    }
    const members = use === 'stored' ? columns?.members.get(column.toLowerCase()) : undefined;
    if (members !== undefined && values.some((value) => isNoMember(value, members, json))) {
      findings.push({ field, code: 'invalid_type', message: `${field} ${NOT_STORED}` });
      continue;
    }
    const kind = kindOf(columns, column);
    const why = firstRefusal(values, kind, use, dialect);
    if (why !== undefined) {
      const sentKeys = values.filter((value) => value !== stamped[field]);
      const remedy = field === 'id' ? REMEDY : firstRefusal(sentKeys, kind, use, dialect) === undefined ? ORGANIZATION_REMEDY : RELATED_REMEDY;
      findings.push({ field, code: 'invalid_number', message: `${field} ${why} ${remedy}` });
      continue;
    }
    // [#45981] A number as well as a text.
    const range = use === 'stored' ? kind?.range : undefined;
    const outside = range && values.map((value) => outsideRange(value, range)).find((side) => side !== undefined);
    if (outside) findings.push({ field, code: outside, message: `${field} ${OUT_OF_RANGE}` });
  }
  return findings;
}

const isWideBits = (kind: ColumnKind): kind is WideBits => typeof kind === 'object' && !('whole' in kind);

interface KeyFinding { field: string; code: FieldErrorCode; message: string }

function keyRefusal(object: string, findings: readonly KeyFinding[]): Error {
  const err = validationFailure(
    `${findings.map(({ message }) => message).join(' ')} Nothing was written.`,
    findings.map((finding) => ({ ...finding, message: `${finding.message} Nothing was written.` })),
  ) as Error & { status?: number; object?: string };
  err.status = VALIDATION_FAILED_STATUS;
  err.object = object;
  return err;
}
