// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46510] A long `$in` / `$nin` list on a `Field.datetime` column, on SQLite,
 * PostgreSQL and MySQL.
 *
 * `sql-driver-instant-grain.ts` compares each member as the half-open range of
 * its millisecond, two bound values joined by `or`. A long list met three
 * limits that way: SQLite's expression depth (1,000), PostgreSQL's 65,535
 * values a statement may bind, and the argument limit of the one call that
 * hands the query builder a fragment's values (on all three). MySQL also tested
 * each row against every range in turn.
 *
 * The test here is the same one, written once for the whole list. The ranges
 * are sorted and put end to end, so a stored value is in the list exactly when
 * the number of bounds at or before it is ODD:
 *
 * | Dialect | `$in` |
 * |---|---|
 * | PostgreSQL | `col >= FIRST and col < LAST and width_bucket(col, ?) % 2 = 1`, the bounds as one array |
 * | SQLite | `col IN (SELECT value FROM json_each(?))`, the members as one JSON array |
 * | MySQL | the bounds as a binary search, in runs of {@link MYSQL_RUN_MEMBERS} members |
 *
 * - **PostgreSQL** stores the microsecond, so equality is no option.
 *   `width_bucket` searches the sorted array and compares in the column's own
 *   type, as the ranges did (⛔ not `date_trunc`, which a text column retyped to
 *   `datetime` does not have). The two outer bounds let an index narrow the read.
 * - **SQLite** compares the canonical text, which holds the millisecond itself:
 *   the range and the equality select the same rows, and the equality uses an
 *   index. A column not yet proved canonical is read through its repair.
 * - **MySQL** has no array to bind and can hold a finer value (an external
 *   `datetime(6)`), so its bounds stay values of the statement.
 *
 * Every form is unknown on a row with no value, as the ranges are. SQL Server
 * and Oracle keep their ranges: SQL Server refuses a list this long before it
 * is compiled, and Oracle was not measured.
 */

import type { Knex } from 'knex';
import { LONG_LIST_MEMBERS } from '@objectstack/core';

/** An SQL fragment with its bindings, in order. */
interface SqlFragment {
  readonly sql: string;
  readonly bindings: readonly unknown[];
}

/** The longest list compared range by range: a member binds two values, so half of the plain list's size. */
export const LONG_INSTANT_LIST_MEMBERS = LONG_LIST_MEMBERS / 2;

/** The members of one MySQL fragment, so that its values fit in one call of the query builder. */
const MYSQL_RUN_MEMBERS = 5_000;

/**
 * The bounds of the milliseconds `sorted` names, in order: where a range starts,
 * where it ends, and so on. Neighbouring milliseconds are one range. The last
 * one is open (an odd number of bounds) when nothing can be stored after it.
 */
function boundsOf(sorted: readonly number[], lastInstant: number): number[] {
  const bounds: number[] = [];
  for (const instant of sorted) {
    if (bounds[bounds.length - 1] === instant) bounds.pop();
    else bounds.push(instant);
    bounds.push(instant + 1);
  }
  if (bounds[bounds.length - 1] > lastInstant) bounds.pop();
  return bounds;
}

/** `col` between the first and the last of `bounds`, which an index can answer. */
function within(col: SqlFragment, bounds: readonly unknown[]): SqlFragment {
  const from = { sql: `${col.sql} >= ?`, bindings: [...col.bindings, bounds[0]] };
  if (bounds.length % 2 === 1) return from;
  return { sql: `${from.sql} and ${col.sql} < ?`, bindings: [...from.bindings, ...col.bindings, bounds[bounds.length - 1]] };
}

/** `1` when an odd number of `bounds` is at or before `col`, else `0`, for a `col` {@link within} them. */
function binarySearch(col: SqlFragment, bounds: readonly unknown[]): SqlFragment {
  const bindings: unknown[] = [];
  /** At least `low` of the bounds, and at most `high`, are at or before `col`. */
  const search = (low: number, high: number): string => {
    if (low === high) return String(low % 2);
    const middle = (low + high) >> 1;
    bindings.push(...col.bindings, bounds[middle]);
    return `if(${col.sql} < ?, ${search(low, middle)}, ${search(middle + 1, high)})`;
  };
  return { sql: search(1, bounds.length % 2 === 1 ? bounds.length : bounds.length - 1), bindings };
}

/**
 * Emit `$in` (or `$nin`, when `negated`) of the milliseconds `instants` names
 * into `builder`, attached by `logicalOp`. Returns `false`, nothing emitted,
 * where the list keeps its ranges: it is not longer than
 * {@link LONG_INSTANT_LIST_MEMBERS}, or the dialect is not one of the three.
 *
 * `stored` puts an instant in the column's storage form; `lastInstant` is the
 * last one it has a form for.
 */
export function applyLongInstantList(
  builder: Knex.QueryBuilder,
  logicalOp: 'and' | 'or',
  col: SqlFragment,
  instants: readonly number[],
  negated: boolean,
  stored: (instant: number) => unknown,
  lastInstant: number,
): boolean {
  const dialect: unknown = (builder as any).client?.dialect;
  if (instants.length <= LONG_INSTANT_LIST_MEMBERS) return false;
  if (dialect !== 'postgresql' && dialect !== 'sqlite3' && dialect !== 'mysql') return false;
  const sorted = [...new Set(instants)].sort((a, b) => a - b);

  const tests: SqlFragment[] = [];
  if (dialect === 'sqlite3') {
    tests.push({
      sql: `${col.sql} ${negated ? 'not in' : 'in'} (select value from json_each(?))`,
      bindings: [...col.bindings, JSON.stringify(sorted.map(stored))],
    });
  } else if (dialect === 'postgresql') {
    const bounds = boundsOf(sorted, lastInstant).map(stored);
    const bucket = { sql: `width_bucket(${col.sql}, ?) % 2 = ${negated ? 0 : 1}`, bindings: [...col.bindings, bounds] };
    const outer = within(col, bounds);
    tests.push(negated ? bucket : { sql: `(${outer.sql} and ${bucket.sql})`, bindings: [...outer.bindings, ...bucket.bindings] });
  } else {
    for (let i = 0; i < sorted.length; i += MYSQL_RUN_MEMBERS) {
      const bounds = boundsOf(sorted.slice(i, i + MYSQL_RUN_MEMBERS), lastInstant).map(stored);
      const outer = within(col, bounds);
      const search = binarySearch(col, bounds);
      tests.push({
        sql: `${negated ? 'not ' : ''}(${outer.sql} and ${search.sql} = 1)`,
        bindings: [...outer.bindings, ...search.bindings],
      });
    }
  }

  builder[logicalOp === 'or' ? 'orWhere' : 'where']((group: Knex.QueryBuilder) => {
    if (!negated) {
      for (const test of tests) group.orWhereRaw(test.sql, test.bindings as any);
      return;
    }
    // [#5298] A row with no value is not in the list.
    group.whereRaw(`${col.sql} is null`, col.bindings as any).orWhere((all: Knex.QueryBuilder) => {
      for (const test of tests) all.whereRaw(test.sql, test.bindings as any);
    });
  });
  return true;
}
