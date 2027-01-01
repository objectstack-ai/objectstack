// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42834] A VALUE the database refused: what a write answers when PostgreSQL
 * or MySQL will not store what the caller sent, and what a statement answers
 * when they will not read a value it compares against.
 *
 * Before this module both left the driver as a fault: a write threw the
 * dialect's own error (`22007`, `ER_DATA_TOO_LONG`), a read ended in
 * `DATABASE_ERROR` / 500, and the caller read "Internal data error" for text
 * one character too long. The answer now is the one the write path already
 * gives an unstorable value: `VALIDATION_FAILED` / 400 with `fields`, naming
 * the field and the reason in the ADR-0114 vocabulary. What a database accepts
 * does not move: nothing is judged before the statement, so a value it stores
 * is still stored.
 *
 * ## What is recognised, and what stays a fault
 *
 * A refusal is claimed only when the database's error is TRACED to a value of
 * this write. MySQL names the column. PostgreSQL does not, but either says
 * which bound parameter it could not read (the error's `where`), or states the
 * limit that was passed (`character varying(255)`, `10^35`), which the written
 * values are then held against. An error that traces to no written value (a
 * trigger's own insert, a cast inside a predicate) is returned as `undefined`
 * and stays the fault it was.
 *
 * A value a statement only COMPARES against answers `INVALID_FILTER` / 400
 * ({@link predicateValueRefusal}), and only where the database's own error says
 * a bound value was at fault: that is not the guess `backendStatementFault`
 * refuses to make for the other states. The field is not named there. A text
 * that is no uuid is one of them ([#46598]); a text against a number column
 * (the same `22P02`) is left to the engine's own comparand door.
 *
 * ⛔ No refusal text carries the value or any of the dialect's words: both
 * PostgreSQL and MySQL quote the value in their own diagnostic. The dialect
 * error rides along as a non-enumerable `cause`, as on the other envelopes.
 *
 * SQL Server and Oracle are read next door (`sql-driver-federated-value-refusal.ts`,
 * [#46598]), for a value that is written. A value they only compare stays a
 * fault, but for a uuid, which is judged before the statement
 * (`sql-driver-federated-key-text.ts`, `sql-driver-oracle-dialect.ts`).
 *
 * One refusal is not about a value: a write that found its rows by a field of an
 * external object that has no remote column
 * ({@link rowsByFieldWithoutRemoteColumnRefusal}), on every dialect.
 */

import type { FieldErrorCode } from '@objectstack/spec/api';
import type { ValueShapeFieldDef } from '@objectstack/spec/data';
import { validationFailure, VALIDATION_FAILED_STATUS } from '@objectstack/types';
import type { Knex } from 'knex';
import type { SqlDriver } from './sql-driver.js';
import { indexedKeyColumns } from './schema-drift.js';
import { federatedMisfits, type FederatedMisfit } from './sql-driver-federated-value-refusal.js';
import { rowsByFieldWithoutRemoteColumnRefusal } from './sql-driver-field-mapping.js';
import { needsWrittenValue } from './sql-driver-federated-key-text.js';
import { heldColumnTypes } from './sql-driver-instant-order-federated.js';
import { lockConflictRefusal } from './sql-driver-lock-conflict.js';
import { NUMERIC_SCALAR_TYPES, unsupportedFilterError } from './sql-driver-top-level.js';

/** The `SqlDriver` members {@link writeValueRefusal} reads, present on every write facet's host. */
export interface ValueRefusalHost {
  getBuilder: SqlDriver['getBuilder'];
  remoteColumn: SqlDriver['remoteColumn'];
  readonly valueShapeFields: SqlDriver['valueShapeFields'];
}

/** One field of {@link SqlDriver.valueShapeFields}: its declared value shape and, on a table this driver builds, its column's width. */
export interface DeclaredValueShape extends ValueShapeFieldDef {
  /** The `varchar(n)` width the field's column is created with, `null` when it is not a varchar. */
  varcharChars?(): number | null;
}

/** The width of the `id` column of every table this driver builds, whatever a field named `id` declares. */
const ID_VARCHAR_CHARS = 255;

/**
 * `shapes` with each field's column width, which PostgreSQL's 22001 is held
 * against. `varcharColumnChars` is the driver's mirror of `createColumn`; it is
 * asked when a write was refused, not at registration, because the width of a
 * file column follows a deployment fact that is read later.
 */
export function withVarcharWidths(
  shapes: Record<string, ValueShapeFieldDef>,
  table: Parameters<typeof indexedKeyColumns>[0],
  varcharColumnChars: SqlDriver['varcharColumnChars'],
): Record<string, DeclaredValueShape> {
  return Object.fromEntries(Object.entries(shapes).map(([name, shape]) => [name, {
    ...shape,
    varcharChars: () => name === 'id' ? ID_VARCHAR_CHARS : varcharColumnChars(table.fields[name], indexedKeyColumns(table).get(name)),
  }]));
}

type DialectError = { code?: unknown; message?: unknown; where?: unknown; detail?: unknown };

/** One refused field: the entry `fields` carries. */
interface RefusedField {
  field: string;
  code: FieldErrorCode;
  message: string;
}

type Reason = { code: FieldErrorCode; says: string };

const NUL_REASON: Reason = {
  code: 'invalid_format',
  says: 'holds the NUL character (U+0000), which PostgreSQL text cannot store. Remove it.',
};
const DATE_REASON: Reason = {
  code: 'invalid_date',
  says: 'is not a date the database can store. Send an ISO 8601 date, or null for no value.',
};
/**
 * The same of an external column whose field is not declared as a date: the text
 * goes to the database as it is written, and Oracle reads it by the date format
 * of its own session, which an ISO 8601 date need not match.
 */
const UNDECLARED_DATE_REASON: Reason = {
  code: 'invalid_date',
  says: 'is not a date the database can store. The field is not declared as a date, so its text is sent as it is ' +
    'written: write the date in the form this database reads, or send null for no value.',
};
const TIME_REASON: Reason = {
  code: 'invalid_time',
  says: 'is not a time the database can store. Send HH:MM or HH:MM:SS, or null for no value.',
};
const NUMBER_REASON: Reason = {
  code: 'invalid_number',
  says: 'is not a number the database can store. Send a number, or null for no value.',
};
const WHOLE_NUMBER_REASON: Reason = {
  code: 'invalid_number',
  says: 'is not a whole number its database column can store. Send a smaller whole number, or null for no value.',
};
const BOOLEAN_REASON: Reason = { code: 'invalid_boolean', says: 'is not a boolean. Send true, false or null.' };
const TYPE_REASON: Reason = { code: 'invalid_type', says: 'is not a value its database column can store.' };

const REQUIRED_REASON: Reason = { code: 'required', says: 'is required: its database column takes no null.' };
const OMITTED_REASON: Reason = { code: 'required', says: 'is required: its database column takes no null and has no default value.' };

/** [#46598] By what {@link federatedMisfits} says of a column's value; a length and a range are worded with their own. */
const MISFIT_REASONS: Readonly<Record<Exclude<FederatedMisfit, 'length' | 'range'>, Reason>> = {
  number: NUMBER_REASON,
  whole: WHOLE_NUMBER_REASON,
  boolean: BOOLEAN_REASON,
  date: DATE_REASON,
  time: TIME_REASON,
  type: TYPE_REASON,
};

function tooLong(limit?: string): Reason {
  return {
    code: 'max_length',
    says: `is longer than its database column can store${limit ? ` (at most ${limit} characters)` : ''}.`,
  };
}

function outOfRange(values: readonly unknown[]): Reason {
  const says = 'is outside the range its database column can store.';
  if (values.length > 0 && values.every((v) => Number(v) < 0)) return { code: 'min_value', says };
  return { code: 'max_value', says };
}

/** The reason a value of the dialect type named `type` was not read (`date`, `timestamp with time zone`, `integer`…). */
function unreadableReason(type: string): Reason {
  if (/^(?:date|datetime|timestamp)/i.test(type)) return DATE_REASON;
  if (/^time/i.test(type)) return TIME_REASON;
  if (/^(?:integer|bigint|smallint)/i.test(type)) return WHOLE_NUMBER_REASON;
  if (/^(?:numeric|decimal|double|real|float)/i.test(type)) return NUMBER_REASON;
  if (/^boolean/i.test(type)) return BOOLEAN_REASON;
  return TYPE_REASON;
}

/**
 * PostgreSQL's `character_not_in_repertoire` for the one byte a JS string can
 * bring it, U+0000, and [#46607] its `untranslatable_character` for the same
 * character escaped in a JSON value, which `jsonb` cannot hold.
 */
export function isNulCharacterRefusal(error: unknown): boolean {
  const e = error as DialectError | null | undefined;
  if (e?.code === '22P05') return typeof e.detail === 'string' && e.detail.startsWith('\\u0000 ');
  return e?.code === '22021' && typeof e.message === 'string' && /0x00\s*$/.test(e.message);
}

function withCause(err: Error, cause: unknown): Error {
  Object.defineProperty(err, 'cause', { value: cause, enumerable: false, writable: true, configurable: true });
  return err;
}

/** The bound parameter PostgreSQL says it could not read, from the error's `where`. */
function refusedParameter(error: DialectError): number | undefined {
  const n = typeof error.where === 'string' ? /portal parameter \$(\d+)/.exec(error.where)?.[1] : undefined;
  return n === undefined ? undefined : Number(n);
}

/**
 * The type PostgreSQL says it could not read a text as, from its own sentence.
 * The first one is its own: the statement in front of it holds `$n` for each
 * value, and the text it quotes behind it is the caller's and can spell anything.
 */
function unreadType(message: string): string | undefined {
  return /(?:^| - )invalid input syntax for type ([a-z][a-z ]*): "/.exec(message)?.[1];
}

/**
 * The `INVALID_FILTER` / 400 for a statement refused over a value it compares
 * against, or `undefined` when the database's error does not say that.
 *
 *  - PostgreSQL names the bound parameter it could not read: a date, time or
 *    zone it does not know, a number past the column's range (which it reports
 *    as unreadable, not out of range, once JavaScript spells it `1e+40`), or a
 *    text holding U+0000. Also a text that is no uuid, against a uuid column.
 *    And half of an emoji, in a text compared with a JSON-stored field
 *    ({@link isHalfPairComparand}).
 *  - MySQL says `Incorrect DATE value: '…'` of a value a read compares. In an
 *    UPDATE or DELETE it names the column too, see {@link isComparedColumn}.
 */
export function predicateValueRefusal(error: unknown): Error | undefined {
  const e = error as DialectError | null | undefined;
  if (typeof e?.code !== 'string' || typeof e.message !== 'string') return undefined;
  // [#46607] The escaped character is the comparand's only when PostgreSQL says so:
  // a statement of someone else's may cast a stored value that holds it.
  if (isNulCharacterRefusal(error) && (e.code !== '22P05' || refusedParameter(e) !== undefined)) {
    return unreadableComparandError(
      'A text value this query compares against holds the NUL character (U+0000). PostgreSQL text ' +
        'cannot hold that character, so no stored value can match and the query was not run. Remove ' +
        'the character from the value.',
      error,
    );
  }
  if (isHalfPairComparand(e)) return unreadableComparandError(HALF_PAIR_COMPARAND, error);
  if (e.code === '22P02' && refusedParameter(e) !== undefined && unreadType(e.message) === 'uuid') {
    return unreadableComparandError(NOT_A_UUID, error);
  }
  const unreadable =
    e.code === 'ER_WRONG_VALUE'
      ? /Incorrect (?:DATE|DATETIME|TIMESTAMP|TIME) value: '[\s\S]*'\s*$/.test(e.message)
      : refusedParameter(e) !== undefined &&
        (/^(?:22003|22007|22008|22023)$/.test(e.code) ||
          (e.code === '22P02' && /type (?:smallint|integer|bigint): "-?\d(?:\.\d+)?e\+\d+"\s*$/.test(e.message)));
  return unreadable ? unreadableComparandError(UNREADABLE_COMPARAND, error) : undefined;
}

const UNREADABLE_COMPARAND =
  'A value this query compares against is not one the database can read for its field: an empty ' +
  'string or a boolean on a date or a time, or a number past the range of the column. The query ' +
  'was not run. Correct the value, or compare with null to match records that have none.';

const HALF_PAIR_COMPARAND =
  'A text value this query looks for in a list or a JSON field holds half of a surrogate pair, which is ' +
  'what is left when a text is cut inside an emoji. The database cannot read that half, so the query was ' +
  'not run. Send the whole character, or remove the half from the value.';

/** One quoted literal of the statement in knex's MySQL message, with the call it stands in when that is `JSON_CONTAINS`. */
const MYSQL_LITERAL = /(JSON_CONTAINS\((?:`[^`]+`\.?)+, )?'((?:[^'\\]|\\[\s\S])*)'|`[^`]+`/g;

/**
 * Whether a JSON text was refused over half of a surrogate pair that a value of
 * THIS statement holds. A stored text, or one a view casts, may hold a half too,
 * and stays the fault it was.
 *
 * PostgreSQL names the bound parameter. The line is matched from its start: the
 * line in front of it quotes the JSON text, which can spell anything.
 *
 * MySQL names no value, and its argument number is not to be trusted (it says
 * `argument 1` of a bound second one). So the values are read where knex put
 * them, in the statement at the head of the message: `jsonMembershipPredicate`
 * sends each as the second argument of `JSON_CONTAINS`, written by
 * `JSON.stringify`, which escapes a half and leaves a whole pair as it is.
 */
function isHalfPairComparand(e: DialectError): boolean {
  if (e.code === '22P02') {
    return typeof e.detail === 'string' && /^Unicode (?:low|high) surrogate must /.test(e.detail)
      && typeof e.where === 'string' && /^unnamed portal parameter \$\d+/m.test(e.where);
  }
  if (e.code !== 'ER_INVALID_JSON_TEXT_IN_PARAM') return false;
  const message = e.message as string;
  const refusal = message.lastIndexOf(' - Invalid JSON text in argument ');
  if (refusal === -1 || !/"The surrogate pair in string is invalid\."/.test(message.slice(refusal))) return false;
  for (const [, call, literal] of message.slice(0, refusal).matchAll(MYSQL_LITERAL)) {
    if (call === undefined) continue;
    // Out of the SQL literal, then past the escaped backslashes of the JSON text.
    if (/\\ud[89a-f]/.test(literal!.replace(/\\([\s\S])/g, '$1').replace(/\\\\/g, ''))) return true;
  }
  return false;
}

/** [#46598] MySQL, SQL Server and Oracle say the same before the statement, where the column is known. */
const NOT_A_UUID =
  'This query compares a uuid column with a value that is not a uuid. Only uuid text can be ' +
  'compared with it, the form the column reads back as. The filter was NOT applied.';

/**
 * Built from a dialect error AFTER the statement ran, so it holds no filter node
 * to ask the provenance of, and needs none: the text names no field and no value.
 */
function unreadableComparandError(message: string, cause: unknown): Error {
  return withCause(unsupportedFilterError(message), cause);
}

/**
 * Whether the UPDATE or DELETE at the head of knex's message compares `column`.
 * MySQL names a column for a value it compared there too, in the sentence it
 * uses for a value it stores; a column that is neither written nor compared is
 * a trigger's.
 */
function isComparedColumn(message: string, column: string): boolean {
  return /^(?:update|delete)\b/.test(message) && message.slice(message.indexOf(' where ')).includes(`\`${column}\``);
}

const QUOTED = /"((?:[^"]|"")+)"/g;

/**
 * Where PostgreSQL's parameter `$n` stands in the statement knex compiled: the
 * column it is written to, `'predicate'` when it is only compared, or `null`
 * when the text is not one of the two shapes the write exits send. knex puts
 * the compiled statement at the head of the error's message, with `$n` where
 * the values were bound, so nothing the caller sent is parsed.
 */
function columnOfParameter(message: string, n: number): string | 'predicate' | null {
  const insert = /^insert into (?:"(?:[^"]|"")+"\.)*"(?:[^"]|"")+" \(((?:"(?:[^"]|"")+"(?:, )?)+)\) values /.exec(message);
  if (insert) {
    const columns = [...insert[1].matchAll(QUOTED)].map((m) => m[1].replace(/""/g, '"'));
    let depth = 0;
    let column = 0;
    const tokens = /'(?:[^']|'')*'|"(?:[^"]|"")*"|\$(\d+)|[(),]/g;
    tokens.lastIndex = insert[0].length;
    for (let t = tokens.exec(message); t !== null; t = tokens.exec(message)) {
      if (t[1] !== undefined) {
        if (Number(t[1]) === n) return depth > 0 ? (columns[column] ?? null) : 'predicate';
      } else if (t[0] === '(') {
        if (++depth === 1) column = 0;
      } else if (t[0] === ')') depth--;
      else if (t[0] === ',' && depth === 1) column++;
    }
    return null;
  }
  const written = /^update (?:"(?:[^"]|"")+"\.)*"(?:[^"]|"")+" set /.exec(message);
  if (!written) return /^delete from /.test(message) ? 'predicate' : null;
  const assignment = /"((?:[^"]|"")+)" = \$(\d+)(?=, "| where |$| - )/y;
  let at = written[0].length;
  while (at < message.length && !message.startsWith(' where ', at)) {
    assignment.lastIndex = at;
    const hit = assignment.exec(message);
    if (hit && Number(hit[2]) === n) return hit[1].replace(/""/g, '"');
    // The next assignment: past this one, or past a raw expression such as CURRENT_TIMESTAMP.
    const next = message.indexOf(', "', hit ? assignment.lastIndex : at);
    const where = message.indexOf(' where ', hit ? assignment.lastIndex : at);
    if (next === -1 || (where !== -1 && where < next)) break;
    at = next + 2;
  }
  return 'predicate';
}

/**
 * The refusal a failed write owes its caller, or `undefined` when the error is
 * not a value refusal and must be thrown as it is. Every write exit asks here,
 * so a write that lost to another transaction is answered here too
 * ({@link lockConflictRefusal}).
 *
 * `rows` are the rows as they were bound (after `formatInput` and the column
 * map); a delete passes none, since it writes no value.
 */
export function writeValueRefusal(
  host: ValueRefusalHost,
  object: string,
  rows: readonly Record<string, unknown>[],
  error: unknown,
): Error | undefined {
  const e = error as DialectError | null | undefined;
  if (typeof e?.code !== 'string' || typeof e.message !== 'string') return undefined;
  const { code, message } = e as { code: string; message: string };
  const conflict = lockConflictRefusal(error);
  if (conflict) return conflict;
  const unmapped = rowsByFieldWithoutRemoteColumnRefusal(host, object, Object.keys(host.valueShapeFields[object] ?? {}), error);
  if (unmapped) return withCause(unmapped, error);

  const written = new Set<string>();
  for (const row of rows) for (const column of Object.keys(row ?? {})) written.add(column);
  const shapes = host.valueShapeFields[object] ?? {};
  // The field a column stores. An unmapped column is named by its own key, which
  // the caller sent; on an object with a column map (a federated table) a
  // column no field declares has only its remote name, and that is not told.
  const mapped = Object.keys(shapes).some((field) => host.remoteColumn(object, field, field) !== field);
  const fieldOf = (column: string): string | undefined =>
    [...Object.keys(shapes), 'id'].find((field) => host.remoteColumn(object, field, field) === column) ??
    (mapped ? undefined : column);
  const typeOf = (column: string): string => String(shapes[fieldOf(column) ?? '']?.type ?? '');
  const valuesOf = (column: string): unknown[] => rows.map((row) => row?.[column]).filter((v) => v !== undefined && v !== null);
  const refuse = (columns: readonly string[], reason: Reason, named = true): Error | undefined =>
    columns.length === 0 ? undefined : refuseEach(columns.map((column) => [column, reason]), named);
  const refuseEach = (refused: ReadonlyArray<readonly [column: string, reason: Reason]>, named = true): Error => {
    const fields = (named ? refused : [])
      .map(([column, reason]) => ({ field: fieldOf(column), code: reason.code, says: reason.says }))
      .filter((entry): entry is typeof entry & { field: string } => entry.field !== undefined)
      .map(({ field, code: reason, says }) => ({ field, code: reason, message: `${field} ${says}` }));
    const err = validationFailure(
      fields.length > 0 ? fields.map((f) => f.message).join(' ') : `A value of this '${object}' record ${refused[0]![1].says}`,
      fields satisfies RefusedField[],
    ) as Error & { status?: number; object?: string };
    err.status = VALIDATION_FAILED_STATUS;
    err.object = object;
    return withCause(err, error);
  };

  // [#46598] SQL Server and Oracle.
  const misfits = federatedMisfits(error, {
    columns: written,
    valuesOf,
    // Read when a refusal has to be explained, from what the write read before its statement.
    get types() { return heldColumnTypes(host.getBuilder(object) as Knex.QueryBuilder); },
  });
  if (misfits !== undefined) {
    return refuseEach([...misfits].map(([column, why]) => [
      column,
      why === 'length' ? tooLong()
        : why === 'range' ? outOfRange(valuesOf(column))
        // A boolean on Oracle is a `NUMBER(1)`, so the declared type speaks first there.
        : /^(?:boolean|toggle)$/.test(typeOf(column)) ? BOOLEAN_REASON
        : why === 'date' && !/^date(?:time)?$/.test(typeOf(column)) ? UNDECLARED_DATE_REASON : MISFIT_REASONS[why],
    ]));
  }

  // [#45981] The engine reads the column of a refused null, but it cannot tell which
  // field has a remote name of its own. One that has none keeps the engine's words. A null
  // this write did not send is a trigger's own, and stays the fault it was.
  if (code === 'ER_BAD_NULL_ERROR') {
    const column = /Column '([^']+)' cannot be null\s*$/.exec(message)?.[1];
    if (column === undefined || !rows.some((row) => row?.[column] === null)) return undefined;
    const field = fieldOf(column);
    return field === undefined || field === column ? undefined : refuse([column], REQUIRED_REASON);
  }

  // [#45981] A column the write left out, which has no value of its own. The sentence is the same
  // for a trigger's own insert, so it is held against what the catalog said of this table.
  if (code === 'ER_NO_DEFAULT_FOR_FIELD') {
    const missing = /Field '([^']+)' doesn't have a default value\s*$/.exec(message)?.[1]?.toLowerCase();
    const column = Object.keys(shapes).filter((field) => field !== 'id').map((field) => host.remoteColumn(object, field, field))
      .find((name) => name.toLowerCase() === missing);
    if (column === undefined || rows.every((row) => row?.[column] !== undefined)) return undefined;
    return needsWrittenValue((host.getBuilder(object) as Knex.QueryBuilder).client, object, column) ? refuse([column], OMITTED_REASON) : undefined;
  }

  // MySQL names the column in every one of its value refusals.
  if (/^(?:ER_DATA_TOO_LONG|ER_WARN_DATA_OUT_OF_RANGE|ER_TRUNCATED_WRONG_VALUE|ER_TRUNCATED_WRONG_VALUE_FOR_FIELD|WARN_DATA_TRUNCATED)$/.test(code)) {
    const column = /for column '([^']+)' at row \d+\s*$/.exec(message)?.[1];
    if (column === undefined) return undefined;
    if (!written.has(column)) return isComparedColumn(message, column) ? unreadableComparandError(UNREADABLE_COMPARAND, error) : undefined;
    if (code === 'ER_DATA_TOO_LONG') return refuse([column], tooLong());
    if (code === 'ER_WARN_DATA_OUT_OF_RANGE') return refuse([column], outOfRange(valuesOf(column)));
    // The dialect's type word. A boolean column is MySQL's `tinyint`, so the declared type speaks first there.
    const type = /Incorrect (\w+) value: '[\s\S]*' for column '[^']+' at row \d+\s*$/.exec(message)?.[1] ?? '';
    return refuse([column], /^(?:boolean|toggle)$/.test(typeOf(column)) ? BOOLEAN_REASON : unreadableReason(type));
  }

  // A list or JSON field a bulk update or delete compares; MySQL refuses a stored one by another code.
  if (code === 'ER_INVALID_JSON_TEXT_IN_PARAM') return predicateValueRefusal(error);

  // 22023 is a date or time whose zone PostgreSQL does not know (`time zone "x" not recognized`).
  if (!/^(?:22001|22003|22007|22008|22021|22023|22026|22P02|22P05)$/.test(code)) return undefined;
  const nul = isNulCharacterRefusal(error);
  const parameter = refusedParameter(e);
  if (parameter !== undefined) {
    const column = columnOfParameter(message, parameter);
    if (column === 'predicate') return predicateValueRefusal(error);
    if (column === null || !written.has(column)) return undefined;
    if (nul) return refuse([column], NUL_REASON);
    if (code === '22003') return refuse([column], outOfRange(valuesOf(column)));
    const type = /(?:invalid input syntax for type |^)([a-z][a-z ]*): "/.exec(message.slice(message.lastIndexOf(' - ') + 3))?.[1];
    return refuse([column], type !== undefined ? unreadableReason(type) : unreadableReason(typeOf(column)));
  }

  // Any other context is a function's or a trigger's: the value refused there
  // is not one of this statement's.
  if (typeof e.where === 'string') return undefined;

  // The value was read and then did not fit its column. The error states the
  // limit and not the column, so the written values are held against it.
  if (code === '22001') {
    const limit = /character(?: varying)?\((\d+)\)\s*$/.exec(message)?.[1];
    if (limit === undefined) return undefined;
    const over = [...written].filter((c) => valuesOf(c).some((v) => typeof v === 'string' && [...v].length > Number(limit)));
    // A value is held against the limit only where its field's column has
    // exactly that limit: a `url` declaring 2000 characters is over 255 and
    // was not refused. No such column means the table is not the one the
    // declaration builds (made earlier, or elsewhere). A single long value is
    // then the refused one; of several, no field is named.
    const widthOf = (column: string): number | null | undefined => {
      const field = fieldOf(column) ?? '';
      if (field !== 'id' || shapes.id) return shapes[field]?.varcharChars?.();
      return Object.values(shapes).some((shape) => shape.varcharChars) ? ID_VARCHAR_CHARS : undefined;
    };
    const exact = over.filter((c) => widthOf(c) === Number(limit));
    if (exact.length > 0) return refuse(exact, tooLong(limit));
    return refuse(over, tooLong(limit), over.length === 1);
  }
  // [#45794] Bits of another length than their `bit(n)` column takes: a true or
  // false (bound as one bit) for a wider column. The error names no column, so
  // one is named only when no other written value could have been refused.
  if (code === '22026') {
    const width = /does not match type bit\((\d+)\)\s*$/.exec(message)?.[1];
    if (width === undefined) return undefined;
    const other = [...written].filter((c) => valuesOf(c).some((v) => /^[01]+$/.test(String(v)) && String(v).length !== Number(width)));
    return refuse(other, TYPE_REASON, other.length === 1);
  }
  if (code === '22003') {
    const digits = typeof e.detail === 'string' ? /absolute value less than (?:10\^(\d+)|1\b)/.exec(e.detail) : null;
    if (!digits) return undefined;
    const bound = 10 ** Number(digits[1] ?? 0);
    const over = [...written].filter((c) =>
      valuesOf(c).some((v) => (typeof v === 'number' || NUMERIC_SCALAR_TYPES.has(typeOf(c))) && Math.abs(Number(v)) >= bound));
    return refuse(over, outOfRange(over.flatMap(valuesOf)));
  }
  return undefined;
}

/** One amount of an `increment`: the field it changes and by how much. */
export interface IncrementAmount {
  readonly field: string;
  readonly by: number;
}

/** What an amount of an `increment` ran into: a column of whole numbers, or the end of the column's range. */
const AMOUNT_REASONS = {
  whole: (): Reason => ({ code: 'invalid_number', says: 'can only change by a whole number: its column stores whole numbers.' }),
  range: outOfRange,
};

/**
 * The same answer for an amount that `incrementById` refuses. `named` is false
 * when one of several fields was refused and the database does not say which.
 */
export function incrementAmountRefusal(
  object: string,
  amounts: readonly IncrementAmount[],
  why: keyof typeof AMOUNT_REASONS,
  { named = true, cause }: { named?: boolean; cause?: unknown } = {},
): Error {
  const { code, says } = AMOUNT_REASONS[why](amounts.map(({ by }) => by));
  const fields: RefusedField[] = named ? amounts.map(({ field }) => ({ field, code, message: `${field} ${says}` })) : [];
  const err = validationFailure(named ? fields.map(({ message }) => message).join(' ') : `A value of this '${object}' record ${says}`, fields);
  return withCause(Object.assign(err, { status: VALIDATION_FAILED_STATUS, object }), cause);
}

/**
 * PostgreSQL's refusal of a SUM that does not fit its column. It names neither
 * column nor parameter, since no bound value was at fault: `integer out of
 * range`, or `numeric field overflow`. A field is named when only one could be
 * meant. An error with a context (`where`) is a trigger's or a parameter's.
 */
export function pgSumRefusal(
  object: string,
  amounts: readonly IncrementAmount[],
  storesWholeNumbers: (field: string) => boolean,
  error: unknown,
): Error | undefined {
  const e = error as DialectError | null | undefined;
  if (e?.code !== '22003' || typeof e.message !== 'string' || e.where !== undefined) return undefined;
  const whole = /(?:smallint|integer|bigint) out of range\s*$/.test(e.message);
  if (!whole && !/numeric field overflow\s*$/.test(e.message)) return undefined;
  const alike = amounts.filter(({ field }) => storesWholeNumbers(field) === whole);
  // An external column may be of another type than its field is declared.
  const meant = alike.length > 0 ? alike : amounts;
  return incrementAmountRefusal(object, meant, 'range', { named: meant.length === 1, cause: error });
}

/** Await a write `statement`, answering {@link writeValueRefusal} for a value the database refused. */
export async function orValueRefusal<T>(
  host: ValueRefusalHost,
  object: string,
  rows: readonly Record<string, unknown>[],
  statement: PromiseLike<T>,
): Promise<T> {
  try {
    return await statement;
  } catch (error) {
    throw writeValueRefusal(host, object, rows, error) ?? error;
  }
}
