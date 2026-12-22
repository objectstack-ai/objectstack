// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39312] A literal `$in` / `$nin` list, emitted within the two dialect
 * ceilings a long list meets.
 *
 * ## The two ceilings
 *
 * - **Oracle** refuses an IN list of more than {@link ORACLE_IN_LIST_MAX_ITEMS}
 *   expressions (ORA-01795). The ceiling is per list, not per statement, so a
 *   longer list is emitted as several lists of at most that many members:
 *   `$in` as their disjunction, `(col IN (…) OR col IN (…))`, and `$nin` as
 *   their conjunction, `(col NOT IN (…) AND col NOT IN (…))`. Both are the same
 *   set test as the one long list under SQL's three-valued logic, member for
 *   member, so the answer is the one the unsplit list gives on every other
 *   dialect.
 * - **SQL Server** refuses a request carrying more than
 *   {@link MSSQL_MAX_REQUEST_PARAMETERS} parameters. That ceiling is per
 *   request, so splitting the list changes nothing: every member is still a
 *   parameter of the one statement. A list whose members alone exceed it can
 *   never run, and is refused before any statement is built —
 *   `INVALID_FILTER` / 400, naming the ceiling — rather than reaching the
 *   server and coming back as its own error. A statement whose lists each fit
 *   but whose parameters together exceed the ceiling still reaches the server
 *   and is answered by its error: this module sees one list, not the statement.
 *
 * ## MySQL: a list a double would blur
 *
 * [#43363] On MySQL a list of two or more members with a numeral text of 16 or
 * more significant digits ({@link listNeedsExactEqualities}) is emitted as a
 * disjunction of single equalities, `(col = ? OR col = ? …)`, and `$nin` as its
 * negation, `NOT (col = ? OR …)`. MySQL compares such an IN list against a
 * `decimal` column as doubles and matches the neighbouring value; each single
 * equality compares exactly, over a `decimal`, `bigint` or text column alike.
 *
 * ## What stays as it was
 *
 * Every other dialect, and every other list within the ceiling, is emitted
 * exactly as before: one `whereIn` / `whereNotIn`, byte-identical SQL. Neither ceiling was
 * measured against a live server here; both are the vendors' documented limits.
 */

import { listNeedsExactEqualities } from './exact-integer-read.js';
import { withheldFilterError } from './sql-driver-top-level.js';

/** The most expressions Oracle accepts in one IN list (ORA-01795). */
export const ORACLE_IN_LIST_MAX_ITEMS = 1_000;

/** The most parameters SQL Server accepts in one request. */
export const MSSQL_MAX_REQUEST_PARAMETERS = 2_100;

/** Which of the two ceilings applies to the datasource compiling the list. */
export interface InListDialect {
  readonly isOracle: boolean;
  readonly isMssql: boolean;
  /** [#43363] MySQL, whose IN list over a `decimal` column compares as doubles. */
  readonly isMysql: boolean;
}

/** Whether `list` is compiled as single equalities on this datasource ([#43363]). */
function comparesMemberByMember(dialect: InListDialect, list: unknown): list is unknown[] {
  return dialect.isMysql && listNeedsExactEqualities(list);
}

/**
 * `(field = m1 OR field = m2 …)` into the group `qb`: the member-for-member
 * definition of `field IN (m1, m2 …)`. The operator is written out because the
 * two-argument `orWhere(field, null)` would emit `IS NULL`, which no IN list
 * means; `= NULL` is unknown, as the list member is.
 */
function equalities(qb: any, field: string, list: readonly unknown[]): void {
  for (const member of list) qb.orWhere(field, '=', member);
}

/** `list` cut into consecutive runs of at most `size` members, in order. */
function chunksOf(list: readonly unknown[], size: number): unknown[][] {
  const out: unknown[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/** Whether `list` is longer than one Oracle IN list may be on this datasource. */
function splitsOnOracle(dialect: InListDialect, list: unknown): list is unknown[] {
  return dialect.isOracle && Array.isArray(list) && list.length > ORACLE_IN_LIST_MAX_ITEMS;
}

/**
 * Refuse a `$in` / `$nin` list that cannot fit in one SQL Server request.
 * A no-op on every other dialect and for every list within the ceiling.
 * `subtree` is the node the refusal is resolved against (author-written or not).
 */
export function assertInListWithinRequestCeiling(
  dialect: InListDialect,
  operator: '$in' | '$nin',
  field: string,
  list: unknown,
  subtree?: unknown,
): void {
  if (!dialect.isMssql || !Array.isArray(list) || list.length <= MSSQL_MAX_REQUEST_PARAMETERS) return;
  const why =
    `a list of ${list.length} values, and SQL Server accepts at most ` +
    `${MSSQL_MAX_REQUEST_PARAMETERS.toLocaleString('en-US')} parameters in one request, so the statement can ` +
    'never run. Read the records in batches of a shorter list, or narrow the filter.';
  throw withheldFilterError(
    `This filter's "${operator}" names ${why} The field is withheld from the message; the full diagnostic is in ` +
      'the server log.',
    `Field "${field}" "${operator}" names ${why}`,
    subtree,
  );
}

/**
 * Emit `field IN (list)` into `builder`, attached by `logicalOp`: one `whereIn`,
 * or on Oracle above {@link ORACLE_IN_LIST_MAX_ITEMS} members a parenthesised
 * disjunction of lists that each fit.
 */
export function emitInList(builder: any, logicalOp: 'and' | 'or', field: string, list: unknown, dialect: InListDialect): void {
  if (comparesMemberByMember(dialect, list)) {
    builder[logicalOp === 'or' ? 'orWhere' : 'where']((qb: any) => equalities(qb, field, list));
    return;
  }
  if (!splitsOnOracle(dialect, list)) {
    builder[logicalOp === 'or' ? 'orWhereIn' : 'whereIn'](field, list);
    return;
  }
  builder[logicalOp === 'or' ? 'orWhere' : 'where']((qb: any) => {
    for (const chunk of chunksOf(list, ORACLE_IN_LIST_MAX_ITEMS)) qb.orWhereIn(field, chunk);
  });
}

/**
 * Emit the value test of `field NOT IN (list)`, OR-attached to `qb` — the
 * callback {@link SqlDriver.applyNullSafeNegative} hands its group: one
 * `orWhereNotIn`, or on Oracle above {@link ORACLE_IN_LIST_MAX_ITEMS} members a
 * parenthesised conjunction of lists that each fit.
 */
export function emitNotInValueTest(qb: any, field: string, list: unknown, dialect: InListDialect): void {
  if (comparesMemberByMember(dialect, list)) {
    qb.orWhereNot((inner: any) => equalities(inner, field, list));
    return;
  }
  if (!splitsOnOracle(dialect, list)) {
    qb.orWhereNotIn(field, list);
    return;
  }
  qb.orWhere((inner: any) => {
    for (const chunk of chunksOf(list, ORACLE_IN_LIST_MAX_ITEMS)) inner.whereNotIn(field, chunk);
  });
}
