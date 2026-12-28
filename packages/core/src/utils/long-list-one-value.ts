// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0172 D3] A list comparison whose list is long reaches PostgreSQL and
 * SQLite as ONE bound value, not as one value for each member.
 *
 * A database limits the values ONE STATEMENT may bind: PostgreSQL takes 65,535
 * and SQLite 32,766. A list bound member by member meets that limit alone, or
 * together with the other lists of its statement, and the statement is refused.
 * As one value a list of any length spends one:
 *
 * | Dialect | `$in` | `$nin` |
 * |---|---|---|
 * | PostgreSQL | `col = ANY(?)`, an array | `col <> ALL(?)` |
 * | SQLite | `col IN (SELECT value FROM json_each(?))`, a JSON array | `col NOT IN (…)` |
 *
 * MySQL is not here: its client writes the values into the statement's text, so
 * nothing is counted (70,000 values answered on MySQL 8.0.46).
 *
 * ## The size
 *
 * A compiler sees one list, never the statement, so {@link LONG_LIST_MEMBERS}
 * is set from what a statement carries in all. A list of at most 1,000 members
 * keeps its form, and 32 such lists fit in SQLite's 32,766 (65 in PostgreSQL's
 * 65,535). A person's access asks for one list for each kind of unit row and
 * organization, three kinds at most, so ten organizations fit even when each
 * list stops just short of the size. Speed does not decide it: the one value
 * was as fast or faster at every length read.
 *
 * ## The same rows
 *
 * PostgreSQL gives the array the column's type and reads each member as it
 * reads a single parameter, so a member it refuses is refused the same way.
 *
 * SQLite compares a JSON member as it is, and does NOT convert a number for a
 * text column, which it does for a bound one. So a list with a number is one
 * value only where the column is declared numeric (`numericColumn`). ⛔ Do not
 * drop that condition, and do not write `SELECT +value` in its place: that
 * converts, but on a REAL column it also rounds the text of a long integer onto
 * its neighbour.
 *
 * A list with a member neither form can carry exactly keeps its form
 * ({@link longListAsOneValue} answers `undefined`).
 *
 * One rule for the two compilers that bind a list, `driver-sql` and
 * `service-analytics`. ⛔ Neither spells its own.
 */

/** The longest list bound member by member on PostgreSQL and SQLite. */
export const LONG_LIST_MEMBERS = 1_000;

/** The dialects on which a long list is bound as one value. */
export type LongListDialect = 'postgres' | 'sqlite';

/** A long list as one bound value, and the test a column takes against it. */
export interface LongListOneValue {
  /** The one value to bind. */
  readonly value: unknown;
  /** `column` tested against `placeholder`, which stands for {@link value}. */
  readonly test: (column: string, placeholder: string, negated: boolean) => string;
}

/** NUL, or half of a surrogate pair: text JSON and a bound value do not carry alike. */
const NOT_ALIKE_IN_JSON = /[\0\p{Cs}]/u;

/**
 * A number whose decimal text every SQLite build reads back as the same double.
 * SQLite 3.49 rounds some numbers that need an exponent; it reads the rest exactly.
 */
const isPlainNumber = (member: number): boolean => Number.isFinite(member) && !String(member).includes('e');

function carriedByPostgres(member: unknown): boolean {
  return member === null || member instanceof Date || ['string', 'number', 'boolean', 'bigint'].includes(typeof member);
}

function carriedBySqlite(member: unknown, numericColumn: boolean): boolean {
  if (member === null) return true;
  if (typeof member === 'string') return !NOT_ALIKE_IN_JSON.test(member);
  return numericColumn && typeof member === 'number' && isPlainNumber(member);
}

const POSTGRES_TEST: LongListOneValue['test'] = (column, placeholder, negated) =>
  `${column} ${negated ? '<> ALL' : '= ANY'}(${placeholder})`;

const SQLITE_TEST: LongListOneValue['test'] = (column, placeholder, negated) =>
  `${column} ${negated ? 'NOT IN' : 'IN'} (SELECT value FROM json_each(${placeholder}))`;

/**
 * `members` as one bound value on `dialect`, or `undefined` when the list keeps
 * its form: it is not longer than {@link LONG_LIST_MEMBERS}, or it has a member
 * the one value does not carry exactly. `numericColumn` says that the column is
 * declared to hold numbers; leave it `false` where that is not known.
 */
export function longListAsOneValue(
  dialect: LongListDialect,
  members: readonly unknown[],
  numericColumn: boolean,
): LongListOneValue | undefined {
  if (members.length <= LONG_LIST_MEMBERS) return undefined;
  if (dialect === 'postgres') {
    return members.every(carriedByPostgres) ? { value: [...members], test: POSTGRES_TEST } : undefined;
  }
  return members.every((member) => carriedBySqlite(member, numericColumn))
    ? { value: JSON.stringify(members), test: SQLITE_TEST }
    : undefined;
}
