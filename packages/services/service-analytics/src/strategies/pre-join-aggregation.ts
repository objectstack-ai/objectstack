// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Adding up by an object's own columns first and joining the related records
 * afterwards, for a statement {@link NativeSQLStrategy} compiles for PostgreSQL.
 *
 * ## Why
 *
 * Grouped by a lookup AND a column of the record it names (`item`,
 * `item.code`), one `SELECT … LEFT JOIN … GROUP BY` says nothing about the
 * second following from the first. PostgreSQL multiplies the two counts of
 * distinct values, expects about as many groups as rows, and adds up on one
 * processor. Grouped by the object's own columns alone, it expects the groups
 * there are and reads the table in parallel.
 *
 * ## When: {@link groupedBeforeJoin}, and nothing the statement adds up or
 * filters by may need a join
 *
 * Every joined record is then the one whose key a group already holds, so the
 * join afterwards finds at most one record per group (`id` is a key) and
 * neither splits, merges, adds nor drops a group: each measure is the same
 * aggregate over the same rows, whatever the aggregate.
 *
 * Read in parallel, PostgreSQL adds doubles in no fixed order, so the last
 * digits of a sum of fractions may differ from one run to the next, as they do
 * in every statement it reads in parallel.
 *
 * Every other query keeps its one `SELECT`:
 *
 * - a related column whose lookup is NOT a dimension: two records with one
 *   value are one group, and a second adding up answers no average and no
 *   distinct count. PostgreSQL's estimate is right there already;
 * - a `limit` or an `offset`: a page cuts among groups of equal rank, and the
 *   two forms may meet those in another order;
 * - every other dialect. MySQL reads the grouped rows through the lookup's
 *   index and took up to three times as long, and SQLite, which has one
 *   processor to give, gained little.
 *
 * ## The read scopes
 *
 * The base object's stays in the `WHERE`, here the grouped `SELECT`'s, so it
 * decides which rows are counted. A joined object's stays in the `ON` of its
 * join, so a group whose related record the reader may not read stays, with
 * nothing joined to it.
 */

import type { AnalyticsSqlDialect } from '../text-match-sql.js';
import { quoteSqlIdentifier } from '../sql-identifier-quote.js';

/** A bare column, or a relationship path ending in one; never an SQL expression. */
const COLUMN_OR_PATH = /^[A-Za-z_]\w*(\.[A-Za-z_]\w*)*$/;

/**
 * The object's own columns to group by first, or `undefined` for a query that
 * keeps its one `SELECT` (the module header says which). `paths` is what each
 * dimension reads: a column of the object, or a relationship path.
 */
export function groupedBeforeJoin(
  dialect: AnalyticsSqlDialect,
  windowed: boolean,
  paths: readonly string[],
): readonly string[] | undefined {
  if (dialect !== 'postgres' || windowed || !paths.every((path) => COLUMN_OR_PATH.test(path))) return undefined;
  const own = new Set(paths.filter((path) => !path.includes('.')));
  const lookups = paths.filter((path) => path.includes('.')).map((path) => path.slice(0, path.indexOf('.')));
  return lookups.length > 0 && lookups.every((lookup) => own.has(lookup)) ? [...own] : undefined;
}

/** The parts of the two-step statement, each in the ANSI spelling and with its placeholders numbered. */
export interface PreJoinStatement {
  /** The base object's table, whose name the grouped rows answer to outside. */
  readonly table: string;
  /** {@link groupedBeforeJoin}'s answer. */
  readonly columns: readonly string[];
  /** Each measure's name and its aggregate over the object's own columns. */
  readonly measures: ReadonlyArray<readonly [name: string, aggregate: string]>;
  /** The conditions on the object's own rows, its read scope included. */
  readonly where: readonly string[];
  /** The dimensions' select items, qualified as in the one `SELECT`. */
  readonly dimensions: readonly string[];
  /** The joins with their conditions, as in the one `SELECT`. */
  readonly joins: string;
  /** The `ORDER BY` clause, or `''`. */
  readonly order: string;
}

/**
 * The statement. The grouped rows take the base table's own name, and their
 * columns keep theirs, so the dimensions and the joins read exactly as in the
 * one `SELECT`. A measure's name inside holds a space, which no column's does.
 */
export function preJoinStatementSql(parts: PreJoinStatement): string {
  const quoted = (name: string) => quoteSqlIdentifier(name, 'postgres');
  const table = quoted(parts.table);
  const columns = parts.columns.map(quoted);
  const inner = [...columns, ...parts.measures.map(([, aggregate], i) => `${aggregate} AS ${quoted(`measure ${i}`)}`)];
  const outer = [...parts.dimensions, ...parts.measures.map(([name], i) => `${table}.${quoted(`measure ${i}`)} AS ${quoted(name)}`)];
  const where = parts.where.length > 0 ? ` WHERE ${parts.where.join(' AND ')}` : '';
  return `SELECT ${outer.join(', ')} FROM (SELECT ${inner.join(', ')} FROM ${table}${where}` +
    ` GROUP BY ${columns.join(', ')}) ${table} ${parts.joins}${parts.order}`;
}
