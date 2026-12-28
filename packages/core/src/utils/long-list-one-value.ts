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
 * | SQLite, text | `col IN (SELECT value FROM json_each(?))`, a JSON array | `col NOT IN (…)` |
 * | SQLite, numbers | `col IN (SELECT value * ? FROM json_each(?))`, with `1` | `col NOT IN (…)` |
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
 * SQLite goes by the column's own storage, which may differ from the field's
 * declaration, so the two forms must agree on every storage:
 *
 * - Text goes as the bare `value`. ⛔ Not as an expression: on a REAL column that
 *   also rounds the text of a long integer onto its neighbour.
 * - A number goes as an expression, `value * ?` with `1` bound. A bare `value`
 *   is NOT converted for a text column, and a bound number is. The bound `1`
 *   makes it the kind of number the client binds: better-sqlite3 and libsql bind
 *   every number as REAL, which a text column reads as `5.0`, and sql.js binds a
 *   32-bit integer as INTEGER, which it reads as `5`. ⛔ Do not write the `1`
 *   into the statement.
 * - A list that mixes the two, or has a member neither form can carry exactly,
 *   keeps its form ({@link longListAsOneValue} answers `undefined`).
 *
 * One rule for the two compilers that bind a list, `driver-sql` and
 * `service-analytics`. ⛔ Neither spells its own.
 */

/** The longest list bound member by member on PostgreSQL and SQLite. */
export const LONG_LIST_MEMBERS = 1_000;

/** The dialects on which a long list is bound as one value. */
export type LongListDialect = 'postgres' | 'sqlite';

/**
 * The test of `column` against a long list bound as one value. `bind` takes each
 * value the test needs, in the order of the text, and answers its placeholder.
 */
export type LongListOneValue = (column: string, bind: (value: unknown) => string, negated: boolean) => string;

/** NUL, or half of a surrogate pair: text JSON and a bound value do not carry alike. */
const NOT_ALIKE_IN_JSON = /[\0\p{Cs}]/u;

/**
 * A number whose decimal text every SQLite build reads back as the same double:
 * a safe integer, or a fraction of at most four decimals and 15 digits. Some
 * builds round the text of others onto a neighbour (libsql's 3.45 from five
 * decimals on, 3.49 with an exponent); up to four decimals, none of 800,000 was.
 */
function isPlainNumber(member: number): boolean {
  if (Number.isInteger(member)) return Number.isSafeInteger(member) && !Object.is(member, -0);
  const text = String(member);
  return /^-?\d+\.\d{1,4}$/.test(text) && text.replace(/[-.]/g, '').length <= 15;
}

/** sql.js binds an integer past 32 bits as REAL, as the other clients bind every number, so it is spelled as one. */
const spelledNumber = (member: unknown): string =>
  Number.isInteger(member) && member !== ((member as number) | 0) ? `${String(member)}.0` : JSON.stringify(member);

function carriedByPostgres(member: unknown): boolean {
  return member === null || member instanceof Date || ['string', 'number', 'boolean', 'bigint'].includes(typeof member);
}

/** The JSON text of `members` and the reading of its members, or `undefined` where the list keeps its form. */
function sqliteJsonList(members: readonly unknown[]): { json: string; numbers: boolean } | undefined {
  if (members.every((member) => member === null || (typeof member === 'string' && !NOT_ALIKE_IN_JSON.test(member)))) {
    return { json: JSON.stringify(members), numbers: false };
  }
  if (members.every((member) => member === null || (typeof member === 'number' && isPlainNumber(member)))) {
    return { json: `[${members.map(spelledNumber).join(',')}]`, numbers: true };
  }
  return undefined;
}

/**
 * `members` as one bound value on `dialect`, or `undefined` when the list keeps
 * its form: it is not longer than {@link LONG_LIST_MEMBERS}, or the one value
 * does not carry its members exactly.
 */
export function longListAsOneValue(dialect: LongListDialect, members: readonly unknown[]): LongListOneValue | undefined {
  if (members.length <= LONG_LIST_MEMBERS) return undefined;
  if (dialect === 'postgres') {
    if (!members.every(carriedByPostgres)) return undefined;
    return (column, bind, negated) => `${column} ${negated ? '<> ALL' : '= ANY'}(${bind([...members])})`;
  }
  const list = sqliteJsonList(members);
  if (list === undefined) return undefined;
  return (column, bind, negated) => {
    const member = list.numbers ? `value * ${bind(1)}` : 'value';
    return `${column} ${negated ? 'NOT IN' : 'IN'} (SELECT ${member} FROM json_each(${bind(list.json)}))`;
  };
}
