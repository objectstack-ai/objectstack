// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { AnalyticsQuery, AnalyticsResult } from '@objectstack/spec/contracts';
import type { Cube } from '@objectstack/spec/data';
import { AggregationMetricType, NUMERIC_VALUE_TYPES, type AggregationFunction } from '@objectstack/spec/data';
import type { AnalyticsStrategy, StrategyContext, DatasetScopedStrategyContext, DurationMeasureSpec } from './types.js';
import {
  declaredDatetimeLowering,
  queryDayZone,
  declaredDateColumn,
  findNestedRelationCondition,
  invalidFilterError,
  lowerAnalyticsWhere,
  normalizeAnalyticsFilterTree,
  normalizeDateRangeWindow,
  toSqlBindValue,
  SQL_CONST_FALSE,
  SQL_CONST_TRUE,
  type NormalizedFilterNode,
} from './filter-normalizer.js';
// [#21376, #21426] The two comparand verdicts the engine's `where` door
// consults at its one field-aware walk — boolean
// (`@objectstack/objectql`'s `boolean-comparand-declared-type-door.ts`) and
// number (`number-comparand-declared-type-door.ts`) — read from the same spec
// modules: one verdict, one set of accepted spellings, one refusal sentence
// each, run as the two arms of one walk on every filter this compiler compiles
// ({@link judgedComparands}).
import {
  BOOLEAN_COMPARAND_DOOR_LIST_OPERATORS,
  BOOLEAN_COMPARAND_DOOR_SCALAR_OPERATORS,
  booleanComparandDoorVerdict,
  booleanComparandFieldVerdict,
  booleanComparandRefusalMessage,
  NUMBER_COMPARAND_DOOR_LIST_OPERATORS,
  NUMBER_COMPARAND_DOOR_SCALAR_OPERATORS,
  numberComparandDoorVerdict,
  numberComparandFieldVerdict,
  numberComparandRefusalMessage,
} from '@objectstack/spec/data';
import { findCrossFieldComparand, findUninterpretableTemporalMember } from '../comparand-shape.js';
import {
  assertReadScopeAdmittedByEngine,
  assertReadScopeCannotVacate,
  compileScopedFilterToSql,
  findReadableIdsLeaf,
  fixedReadLeafPlanHintSql,
  fixedReadLeavesIn,
} from '../read-scope-sql.js';
import { nonTextColumnResolver, textOperatorPolarity } from '../non-text-column.js';
import { declaredValueShapeResolver, whereEmptyLeafSql } from '../empty-operator-sql.js';
// [#20986] The one resolver of the object a relationship-path hop reads.
import { columnObjectOf, relationshipReferenceOf, resolvePathHops, type HopReference } from '../hop-object.js';
import { relationshipHoldingSeveral } from './cross-object-where.js';
import { datasetInvalidError, invalidMemberError } from '../dataset-refusal.js';
import { type LikeShape } from '../like-pattern.js';
import { textMatchPredicateSql, sqlDialectFor, type AnalyticsSqlDialect } from '../text-match-sql.js';
// [#41875] The statement leaves in the executing dialect's identifier quote.
import { lowerIdentifierQuotes, quoteSqlIdentifier } from '../sql-identifier-quote.js';
import { whereContainsMembershipSql } from '../contains-membership-sql.js';
import { whereIntegerColumnComparison } from '../integer-column-comparison-sql.js';
import {
  readScopeJsonColumnClassResolver,
  refuseWhereJsonColumnComparison,
  whereComparisonColumnClass,
} from '../json-column-comparison-refusal.js';
import { JSON_COLUMN_INCOMPATIBLE_OPERATORS } from '@objectstack/core';
// [#25778] The per-row operand of a dataset duration measure, per dialect.
import { durationMeasureIn, durationMeasureKey, durationOperandSql, hasDurationSql } from '../duration-measure-sql.js';
import { scopedMeasureFilter } from '../scoped-measure-key.js';
import { declaredCubeFilterMember, declaredCubeMemberKey } from '../cube-member-key.js';
import { hasJsonMembershipSql, isJsonStoredShape } from '../contains-membership-sql.js';
import { expandEmptyOperator } from '@objectstack/spec/data';
import { resolveAnalyticsDateRangeString } from '@objectstack/core';
import { dateRangeWindowBounds } from '../dataset-executor.js';
import {
  ANALYTICS_GROUP_COUNT_COLUMN,
  GROUP_COUNT_DIALECTS,
  answerWholeGrid,
  groupCountRequestOf,
  hasWindow,
  takeGroupCount,
} from '../dataset-group-count.js';
import { answerRelatedReach } from '../dataset-row-restriction.js';
// [#20889] What each aggregate function ANSWERS, and the `'number'` presenter —
// the rule `driver-sql`'s own `aggregate()` applies, defined once in core.
import { AGGREGATE_ANSWER_KIND, presentAsNumber, presentRecordKey } from '@objectstack/core';
// [#21042, #47904] The whole aggregate call (exact decimals, the PostgreSQL
// boolean cast) and the one column-class predicate it reads: the rule
// `driver-sql`'s own `aggregate()` applies, defined once in core.
import { aggregandColumnClass, aggregateCallSql, mssqlWindow, mssqlWindowSql, type AggregandSqlDialect } from '@objectstack/core';
import { emptyGroupValueFor, isVirtualSearchField } from '@objectstack/spec/data';
import { explicitDateRangeWindow } from '../date-range-array-arm.js';
import { filterFieldNames } from '../dataset-next-step.js';
import { RESTRICTED_BUCKET } from './cross-object-rebucket.js';
// [#46907] The statement that adds up before it joins, and the queries it is for.
import { answerLinesRequest } from '../total-from-lines.js';
import { groupedBeforeJoin, preJoinStatementSql } from './pre-join-aggregation.js';

/**
 * The SQL wrapper for each aggregate a measure's `type` can name.
 *
 * A table rather than a `switch` so its coverage is *assertable*: the aggregate
 * vocabulary lives in `@objectstack/spec` (`AggregationFunction`), the dataset
 * compiler subtracts whatever it cannot lower (`UNSUPPORTED_AGGREGATES` — empty
 * since #6188 retired its two members, `array_agg` and `string_agg`, from the
 * spec itself), and `aggregation-lockstep.test.ts` checks that what remains is
 * exactly the keys below. A `switch` gave that no purchase — the missing case fell to
 * `default: COUNT(*)`, so an aggregate the spec grew would have returned a row
 * count instead of the number the author asked for, silently. objectui#2945.
 *
 * [#21000] These six are also the whole cube metric vocabulary: the
 * custom-SQL-expression metric types (`number`/`string`/`boolean`) were retired
 * from `AggregationMetricType`, so a measure type this table does not key is
 * one the spec does not declare, refused by {@link aggregateOfMeasure}.
 */
const AGGREGATE_SQL: Record<string, (col: string) => string> = {
  // [#10298] `count` takes its COLUMN when the measure declares one. The
  // wrapper used to discard `col` and always emit `COUNT(*)`, so a measure
  // written `{ aggregate: 'count', field: 'resolved_by_article' }` counted
  // ROWS instead of non-null values — and a deflection rate built as
  // `kb_resolved_count / closed_count` read 100% where the truth was 12.5%,
  // with the numerator and denominator printed beside it as 8 and 8. `*` is
  // still `COUNT(*)`: the compiler writes `sql: m.field ?? '*'`, so the star
  // IS the "no field declared" spelling and must keep counting rows.
  'count': (col) => (col === '*' ? 'COUNT(*)' : `COUNT(${col})`),
  'sum': (col) => `SUM(${col})`,
  'avg': (col) => `AVG(${col})`,
  'min': (col) => `MIN(${col})`,
  'max': (col) => `MAX(${col})`,
  'count_distinct': (col) => `COUNT(DISTINCT ${col})`,
};

/**
 * The same six aggregates, restricted to the rows a measure's own `filter`
 * admits (#10298).
 *
 * Spelled `CASE WHEN` rather than SQL-standard `FILTER (WHERE …)` on purpose:
 * `FILTER` is Postgres and SQLite ≥ 3.30 only — MySQL has never had it — and
 * this strategy hand-compiles ONE statement for whichever SQL driver owns the
 * object. A portable conditional aggregate is the only form that cannot answer
 * a syntax error on one supported driver and a number on another.
 *
 * `count` over `*` counts a constant, because `COUNT(CASE WHEN p THEN * END)`
 * is not a thing; over a real column it counts that column's non-null values
 * among the admitted rows, which composes the two corrections this card makes.
 *
 * Keyed identically to {@link AGGREGATE_SQL} — `aggregation-lockstep.test.ts`
 * pins the two key sets equal, so an aggregate added to one and not the other
 * fails a test instead of silently losing its measure filter.
 */
const CONDITIONAL_AGGREGATE_SQL: Record<string, (col: string, pred: string) => string> = {
  'count': (col, pred) => `COUNT(CASE WHEN ${pred} THEN ${col === '*' ? '1' : col} END)`,
  'sum': (col, pred) => `SUM(CASE WHEN ${pred} THEN ${col} END)`,
  'avg': (col, pred) => `AVG(CASE WHEN ${pred} THEN ${col} END)`,
  'min': (col, pred) => `MIN(CASE WHEN ${pred} THEN ${col} END)`,
  'max': (col, pred) => `MAX(CASE WHEN ${pred} THEN ${col} END)`,
  'count_distinct': (col, pred) => `COUNT(DISTINCT CASE WHEN ${pred} THEN ${col} END)`,
};

/** Exported for the lockstep guard — the aggregates this strategy can lower. */
export const SUPPORTED_AGGREGATE_SQL_KEYS = Object.keys(AGGREGATE_SQL);

/**
 * Exported for the same guard — the aggregates this strategy can lower WITH a
 * measure-scoped filter (#10298). Equal to {@link SUPPORTED_AGGREGATE_SQL_KEYS}
 * by construction and pinned equal by the lockstep suite: an aggregate present
 * in one table only would silently drop the author's `filter` rather than fail.
 */
export const CONDITIONAL_AGGREGATE_SQL_KEYS = Object.keys(CONDITIONAL_AGGREGATE_SQL);

/**
 * [#21000] The ONE verdict both strategies give a cube measure's `type`: the
 * aggregate it names, or a refusal.
 *
 * The cube metric vocabulary IS the six aggregates {@link AGGREGATE_SQL}
 * lowers. It used to carry three more — `number` / `string` / `boolean`, "a
 * custom SQL expression returning …", which this strategy emitted verbatim and
 * `ObjectQLStrategy` refused, partitioned by a shared `EXPRESSION_METRIC_TYPES`
 * set. A cube member's `sql` became a column reference, so the three had
 * nothing left to compute (this strategy emitted the column UNAGGREGATED in a
 * grouped statement), and they were retired from `AggregationMetricType` with
 * a prescription. The partition went with them.
 *
 * So a type outside the table is one the spec does not declare, and only a
 * cube that never met `CubeSchema`'s parse can carry one: every door that
 * parses a cube — `defineStack`, the artifact boot, the `analytics_cube` write
 * door — refuses it first. What still arrives here is a cube a host registered
 * in-process from a literal (`CubeRegistry.register` never parses), one stored
 * under the retired vocabulary included. It is REFUSED, never stood down:
 * served, a retired type answered one row's value per group on this path, and
 * the engine path would hand the engine a method no driver declares.
 *
 * The words are the SPEC's, read off the enum itself — no local list of metric
 * types, retired or otherwise, to drift. For a retired member the enum's error
 * map answers the retirement prescription (the aggregate to write instead);
 * for a value it never declared, zod's own message listing the six. An
 * operator reads the sentence `os validate` would have printed for the cube.
 *
 * Bare `Error` — the undeclared-500 tier, unchanged: no spec-valid cube can
 * reach it, and `dataset-refusal.ts`'s header assigns a cube registered
 * without the parse to that tier, never to a 400 that would tell a dashboard
 * user to fix metadata they cannot see. The message is self-authored, so the
 * analytics doors still relay it readable.
 *
 * Keyed on what this runtime can LOWER, with the spec supplying the verdict:
 * `metric-type-coverage.test.ts` pins the table's keys equal to the enum's
 * options, so a member the spec grows fails a test before it reaches the
 * drift sentence below.
 */
export function aggregateOfMeasure(cube: string, member: string, type: unknown): AggregationFunction {
  if (typeof type === 'string' && Object.prototype.hasOwnProperty.call(AGGREGATE_SQL, type)) {
    return type as AggregationFunction;
  }
  const verdict = AggregationMetricType.safeParse(type);
  const why = verdict.success
    ? `@objectstack/spec declares it, but no aggregate here lowers it (${SUPPORTED_AGGREGATE_SQL_KEYS.join(', ')}) — the two vocabularies have drifted.`
    : (verdict.error.issues[0]?.message ?? 'It is not a declared metric type.');
  throw new Error(
    `[Analytics] measure "${member}" on cube "${cube}" cannot be served: its type ` +
      `${JSON.stringify(type)} is not one of the aggregates a cube measure declares. ${why}`,
  );
}

/**
 * [#21365] The `LIMIT` an offset-only window carries, per dialect — `null`
 * where the dialect takes `OFFSET` with no `LIMIT` in front of it.
 *
 * An `offset` with no `limit` is a valid window (every row after the offset),
 * and PostgreSQL runs it as written. SQLite and MySQL do not: their grammar
 * has no `OFFSET` without a `LIMIT`, so `… ORDER BY "note" ASC OFFSET 1`
 * answered `near "OFFSET": syntax error`, a 500, on SQLite — measured at
 * `POST /analytics/query`, where PostgreSQL and the ObjectQL face both
 * answered rows. The cell for a named dialect is that dialect's own "no upper
 * bound", the spelling the driver's query compiler emits for the same window
 * (knex 3.3.0: `limit -1` in the sqlite3 compiler, `limit
 * 18446744073709551615` in the mysql one, nothing in the base compiler
 * PostgreSQL uses), so the native statement and the engine agree on it.
 *
 * `unknown` is not a dialect: it is everything the `sqlDialect` hook could not
 * name, SQLite among it (`text-match-sql.ts` lists the embedder compositions
 * that reach it). Its cell is the largest `LIMIT` every LIMIT dialect parses —
 * SQLite's signed 64-bit maximum, PostgreSQL's `bigint` maximum, inside
 * MySQL's unsigned range — so an unnamed SQLite runs the window too, and an
 * unnamed PostgreSQL answers the rows a bare `OFFSET` answers.
 *
 * ⚠️ The `mysql` cell is NOT MEASURED: no MySQL server is provisionable where
 * this landed, the same declared skip as the `mysql` arm in
 * `text-match-sql.ts`.
 */
const OFFSET_ONLY_LIMIT_SQL: Readonly<Record<Exclude<AnalyticsSqlDialect, 'mssql'>, string | null>> = {
  sqlite: 'LIMIT -1',
  mysql: 'LIMIT 18446744073709551615',
  postgres: null,
  unknown: 'LIMIT 9223372036854775807',
  // [#31626] No `mssql` cell: SQL Server has no `LIMIT` at all, and its window
  // is `@objectstack/core`'s `mssqlWindow` (see {@link windowClauseSql}).
};

/**
 * [#21365] The window clause a statement ends with, for `dialect`: ` LIMIT n`,
 * ` OFFSET n`, both, or `''` for no window.
 *
 * `limit` and `offset` are non-negative integers by contract
 * (`AnalyticsQuerySchema`), refused `400 VALIDATION_FAILED` at the
 * `/analytics` door otherwise, so they are written verbatim. An offset with no
 * limit takes the dialect's no-limit spelling ({@link OFFSET_ONLY_LIMIT_SQL})
 * in front of it.
 *
 * [#31626] SQL Server has no `LIMIT`. Its window is the one `driver-sql`'s
 * find path runs, decided by `mssqlWindow` in `@objectstack/core` and rendered
 * by `mssqlWindowSql` there: this clause carries the tail (`ORDER BY (SELECT
 * NULL)` when the statement is not `ordered` and an offset applies, then
 * `OFFSET n ROWS`, then `FETCH NEXT n ROWS ONLY`), and a lone limit is the
 * `TOP (n)` that {@link windowTopSql} puts after `SELECT`. Before, the
 * dialect took the `unknown` spelling, `LIMIT n`, which SQL Server does not
 * parse — what the `/analytics/sql` echo printed for a federated SQL Server
 * object.
 *
 * Exported so a face that echoes a statement for the same window can render
 * it with the same bytes rather than a second spelling.
 */
export function windowClauseSql(
  limit: number | undefined,
  offset: number | undefined,
  dialect: AnalyticsSqlDialect,
  ordered = false,
): string {
  if (dialect === 'mssql') return mssqlWindowSql(mssqlWindow(limit, offset, ordered)).tail;
  let sql = '';
  if (limit != null) {
    sql += ` LIMIT ${limit}`;
  } else if (offset != null) {
    const noLimit = OFFSET_ONLY_LIMIT_SQL[dialect];
    if (noLimit) sql += ` ${noLimit}`;
  }
  if (offset != null) sql += ` OFFSET ${offset}`;
  return sql;
}

/**
 * [#31626] What a statement carries right after `SELECT` for its window:
 * `'TOP (n) '` on SQL Server when a limit applies with no offset (see
 * {@link windowClauseSql}), `''` on every other dialect, whose window is all
 * in the tail.
 */
export function windowTopSql(
  limit: number | undefined,
  offset: number | undefined,
  dialect: AnalyticsSqlDialect,
): string {
  return dialect === 'mssql' ? mssqlWindowSql(mssqlWindow(limit, offset, true)).top : '';
}

/**
 * [#31394] The dialect `@objectstack/core`'s aggregand policies are asked with.
 * `'mssql'` is named in this package for the text-match arms; the policies
 * state none for it, so it is handed on as `'unknown'` — aggregated as stored,
 * exactly as it was while SQL Server still read as `'unknown'` here.
 */
function aggregandDialectOf(dialect: AnalyticsSqlDialect): AggregandSqlDialect {
  return dialect === 'mssql' ? 'unknown' : dialect;
}

/**
 * [#25907] The NULL placement an `ORDER BY` key states, per dialect — `null`
 * where the dialect has no spelling for it, so the driver's placement stands.
 *
 * A key can still order a NULL after the empty-group identity moved into the
 * statement ({@link withEmptyGroupIdentity}): an aggregate with no identity
 * (`avg`, `min`, `max`) over nothing, and a NULL dimension value. Left to the
 * driver, SQLite sorts it lowest and PostgreSQL highest, so the same sorted,
 * paged query answered a different page per dialect; and the dataset door's
 * post-pass re-sorts a pushed-down page with `applyOrdering`, which keeps NULL
 * last in both directions, so on SQLite the window was cut on one order and
 * shown in another. The stated placement is that comparator's: last, in both
 * directions, the order the ObjectQL face answers too.
 *
 * MySQL has no `NULLS LAST`, and `unknown` covers it among others (see
 * {@link OFFSET_ONLY_LIMIT_SQL}); no one spelling parses on every dialect it
 * covers, so those two keep the driver's placement. ⛔ An `IS NULL` sort
 * expression is not that spelling: PostgreSQL resolves a name inside an
 * expression against the INPUT columns, never the select alias, so a measure
 * aliased like a column would sort on that column. ⚠️ The `mysql` cell is NOT
 * MEASURED, the same declared skip as {@link OFFSET_ONLY_LIMIT_SQL}'s.
 */
const NULLS_LAST_SQL: Readonly<Record<AnalyticsSqlDialect, string | null>> = {
  sqlite: 'NULLS LAST',
  postgres: 'NULLS LAST',
  mysql: null,
  unknown: null,
  // [#31394] As `unknown`, which SQL Server read as until it was named.
  mssql: null,
};

/**
 * [#25907] The `ORDER BY` clause a statement carries for `order`, for
 * `dialect`, or `''` for no order. Each key names a select alias and states
 * the dialect's NULL placement ({@link NULLS_LAST_SQL}).
 */
export function orderClauseSql(
  order: Readonly<Record<string, 'asc' | 'desc'>> | undefined,
  dialect: AnalyticsSqlDialect,
): string {
  const keys = Object.entries(order ?? {});
  if (keys.length === 0) return '';
  const nulls = NULLS_LAST_SQL[dialect];
  return ` ORDER BY ${keys
    .map(([member, dir]) => `${quotedIdentifier(member)} ${dir.toUpperCase()}${nulls ? ` ${nulls}` : ''}`)
    .join(', ')}`;
}

/** [#46536] `order` with each dimension's `reachedColumn` ahead of it. */
function orderByReached(
  order: AnalyticsQuery['order'],
  reachedColumns: ReadonlyMap<string, string>,
): Record<string, 'asc' | 'desc'> | undefined {
  if (!order || reachedColumns.size === 0) return order;
  return Object.fromEntries(Object.entries(order).flatMap(([member, dir]) => {
    const reached = reachedColumns.get(member);
    return [...(reached ? [[reached, 'asc'] as const] : []), [member, dir] as const];
  }));
}

/**
 * [#47904] `sql` with a placeholder of its own for every place a value stands
 * in, its values from `params[from]` on bound again in that order. An aggregate
 * that repeats its filter names `$n` twice, and the raw-SQL bridge reads
 * placeholders by position.
 */
function bindOncePerPlace(sql: string, params: unknown[], from: number): string {
  const values = params.splice(from);
  return sql.replace(/\$(\d+)/g, (_, n: string) => {
    params.push(values[Number(n) - 1 - from]);
    return `$${params.length}`;
  });
}

/** A compiled read scope's SQL with its `?` placeholders numbered as `params` binds them. */
function numberPlaceholders(scope: CompiledReadScope, params: unknown[]): string {
  let i = 0;
  return scope.sql.replace(/\?/g, () => {
    params.push(scope.params[i++]);
    return `$${params.length}`;
  });
}

/**
 * [#25907, #21042] An aggregate's SQL, answering the identity the platform
 * declares for it over NOTHING (`emptyGroupValueFor`, spec
 * `data/aggregation-policy.ts`) where SQL answers NULL.
 *
 * `SUM` over a group whose aggregand is NULL in every row, or over no row a
 * measure-scoped filter admits, is NULL in SQL; summing nothing is `0`, the
 * answer the engine and the ObjectQL face give (#15546). This face folded the
 * NULL in JavaScript after the rows came back, by which time `ORDER BY` and
 * `LIMIT` / `OFFSET` had placed and paged it as a NULL: the folded `0` sat
 * where no `0` sorts, and the page differed per dialect. `COALESCE` in the
 * select list puts the identity where the sort and the window read it, on
 * every dialect, and the echoed statement says so.
 *
 * Read from the policy, never restated, so `avg` / `min` / `max` (no identity)
 * keep their NULL. `count` / `count_distinct` are not wrapped: SQL `COUNT`
 * answers `0` over nothing on every dialect, the identity already.
 */
function withEmptyGroupIdentity(aggregate: string, aggregateSql: string): string {
  const identity = emptyGroupValueFor(aggregate);
  if (identity === undefined || aggregate === 'count' || aggregate === 'count_distinct') return aggregateSql;
  return `COALESCE(${aggregateSql}, ${identity})`;
}

/**
 * A dot-separated chain of bare identifiers — `amount`, `account.amount`,
 * `account.owner.region`. Distinguishes a relationship PATH, which
 * {@link NativeSQLStrategy.qualifyAndRegisterJoin} lowers into joins, from a SQL
 * expression that merely contains a dot. #4157.
 */
const IDENTIFIER_PATH = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/;

/**
 * [#42237] `name` written into the statement as ONE ANSI identifier, `"name"`,
 * with any `"` inside it doubled — the SQL-standard escape. Every name the
 * statement carries that is not a fixed constant goes through here: a
 * dimension's or measure's select alias, an order key, the cube's table, a
 * join's table and alias, and the columns a relationship path qualifies.
 * `CubeSchema` admits any string as a member key, and the answer's row keys
 * are those declared names, so a name with a quote, a space or a keyword in
 * it must still read as that one name.
 *
 * The doubled form is the one every dialect this strategy targets reads:
 * SQLite, PostgreSQL and SQL Server (`QUOTED_IDENTIFIER ON`) directly, and
 * MySQL through the statement's exit lowering ({@link lowerIdentifierQuotes}),
 * which undoes the doubling and writes a backtick identifier, its own quote
 * doubled. A dialect read as `'unknown'` keeps the ANSI text.
 */
function quotedIdentifier(name: string): string {
  return quoteSqlIdentifier(name, 'unknown');
}

/**
 * [#21129] The column a measure's `sql` aggregates, located on the object that
 * declares it — `undefined` for `'*'` and for an expression. A bare identifier
 * is a column of `parentTable`; a relationship path is its last segment, on
 * the object the path's last hop reaches ({@link columnObjectOf}, the one hop
 * resolver: the object this statement joins for that path). The aggregand's
 * operand policy and the presenter both read the column here, so the column
 * whose class shapes the statement and the column whose type presents its
 * answer are one column.
 */
function measureColumnOf(
  cube: Cube,
  parentTable: string,
  sql: string,
  referenceOf: HopReference | undefined,
): { readonly object: string; readonly field: string } | undefined {
  if (sql === '*' || !IDENTIFIER_PATH.test(sql)) return undefined;
  return { object: columnObjectOf(cube, parentTable, sql, referenceOf), field: sql.slice(sql.lastIndexOf('.') + 1) };
}

/**
 * The leaf operators whose compiled clause a NULL column can satisfy, so a
 * joined column's NULL from a row the `LEFT JOIN` reached no parent for would
 * select that row ({@link NativeSQLStrategy}'s `compileFilterNode` leaf arm):
 *
 * - `notSet` — `col IS NULL`, the escape arm of the negative operators' NULL
 *   guard, `$null: true` and `$eq: null`;
 * - `empty` — `col IS NULL OR …` (`empty-operator-sql.ts`);
 * - `notContains` — the constant TRUE on a column that stores no text
 *   (`non-text-column.ts`), and `NOT EXISTS (… json_each(col) …)` on a
 *   JSON-stored one (`contains-membership-sql.ts`), both TRUE on a NULL.
 *
 * Every other operator of the normalized vocabulary compiles to a comparison
 * that is UNKNOWN on a NULL, or to `IS NOT NULL`, and selects no such row.
 */
const NULL_SATISFIED_LEAF_OPERATORS: ReadonlySet<string> = new Set(['notSet', 'empty', 'notContains']);

/**
 * [#20986] The joins ONE statement registers, keyed by alias: each join's SQL
 * and the object it reads — the object {@link resolvePathHops} named for that
 * hop, which `generateSql` then scopes the alias as. One value for both, so
 * the object a statement joins and the object whose read scope it applies to
 * that join cannot differ.
 *
 * Carries the host's {@link HopReference} (the context's
 * `relationshipReference`) so every path the statement walks — a dimension, a
 * measure, a filter member, a time dimension — is resolved with the answer the
 * door admitted the query with.
 *
 * [#21249] …and whether the statement qualifies its base-table columns:
 * `true` exactly when this statement joins something, which
 * {@link NativeSQLStrategy.generateSql} reads off the joins a first compile of
 * the same query registered. See {@link NativeSQLStrategy.qualifyAndRegisterJoin}.
 */
class StatementJoins extends Map<string, { readonly sql: string; readonly object: string }> {
  /** [#46907] Whether a member read an SQL expression, whose tables no join here vouches for. */
  readsExpression = false;

  constructor(
    readonly referenceOf: HopReference | undefined,
    readonly qualifyBaseColumns: boolean,
  ) {
    super();
  }
}

/** An object's read scope as {@link NativeSQLStrategy.applyReadScope} compiled it, its placeholders still `?`. */
interface CompiledReadScope {
  readonly filter: unknown;
  readonly sql: string;
  readonly params: readonly unknown[];
}

/** The read scope of every joined object, by join alias; `undefined` for one that has none. */
type JoinScopes = ReadonlyMap<string, CompiledReadScope | undefined>;

/**
 * [#46536] What a {@link NativeSQLStrategy.reachedColumn} answers. Sorted
 * ascending it places the groups where `applyOrdering` places them on the
 * engine path: {@link RESTRICTED_BUCKET} among the values (first ascending,
 * last descending) and the empty value after both.
 */
const REACHED = { notReachedFirst: 0, value: 1, notReachedLast: 2, empty: 3 } as const;

/**
 * [#21249] The clauses one compile of a query produces, before the base
 * object's read scope is applied and the statement is assembled.
 */
interface StatementClauses {
  readonly tableName: string;
  /** [#46536] The column that says, per grouped dimension of a scoped join, whether its related record was reached. */
  readonly reachedColumns: ReadonlyMap<string, string>;
  readonly params: unknown[];
  /** The dimensions' select items; each measure's name and aggregate follow in {@link measures}. */
  readonly dimensionClauses: readonly string[];
  readonly measures: ReadonlyArray<readonly [name: string, aggregate: string]>;
  readonly groupByClauses: string[];
  readonly whereClauses: string[];
  readonly joins: StatementJoins;
  /** [#46536] The joined objects' read scopes, by join alias, as the `ON` of the join states them. */
  readonly joinConditions: ReadonlyMap<string, string>;
}

// ── [#21376, #21426] The comparand verdicts, on every filter this compiler compiles ──
//
// The engine judges a comparand against a declared boolean or number column at
// its one field-aware filter walk (`@objectstack/objectql`'s
// `number-comparand-declared-type-door.ts`, whose walk carries the boolean arm
// too), by the spec's verdicts (`@objectstack/spec/data`):
//
// - boolean (`booleanComparandDoorVerdict`): `true` / `false` pass, `"true"` /
//   `"false"`, `"1"` / `"0"` and `1` / `0` narrow to the boolean each names,
//   anything else it refuses (`'yes'`, `2`) is `INVALID_FILTER` / 400;
// - number (`numberComparandDoorVerdict`): a number passes, a string the
//   platform's numeric grammar reads (`"12"`, `"1e3"`) narrows to its number,
//   and a string it does not read (`"abc"`, `""`, `"+5"`), a boolean, a `Date`
//   or an array is `INVALID_FILTER` / 400.
//
// This strategy compiles its filters to SQL itself, past that walk, so a
// comparand reached the driver as written. Boolean: on SQLite a stored boolean
// is `1` / `0`, and the string `'true'` equals neither — `{ flag: 'true' }`
// counted no row, and `{ flag: 'yes' }` answered 200 with zero where the engine
// answers 400. Number: `{ amount: 'abc' }` counted no row on SQLite and was a
// `DATABASE_ERROR` / 500 on PostgreSQL, `{ amount: true }` bound `1` and
// answered 200 on both, and `{ amount: { $lte: '9999-12-31' } }` met the bare-day
// window rule and counted every row — each a 400 at the engine door. So the
// same verdicts run here, as the two arms of ONE walk (the engine's shape: the
// two classes are disjoint, so at most one arm judges a member), on the
// caller's `where` (the dataset door's `runtimeFilter` arrives merged into it),
// each measure's own `filter` and the dataset's own scope — every filter that
// reaches `compileFilterNode` — and the strategy answers what the engine door
// answers. ⛔ Nothing here reads a spelling or a number: the verdicts do. ⛔ No
// second rule, and ⛔ no second walk.

/**
 * The declared type of the column a filter member binds against, or
 * `undefined` when the host cannot answer.
 */
type MemberDeclaredType = (member: string) => string | undefined;

/**
 * One arm of {@link narrowComparands}: which columns it judges (its spec's
 * field verdict), the positions it judges there (its spec's operator lists,
 * never a re-listing) and its judgment of ONE comparand at one of them.
 */
interface ComparandArm {
  /** Does this arm judge a column of `declaredType`? The spec's field verdict, `judged` alone. */
  readonly judges: (declaredType: string) => boolean;
  /** The operators whose one comparand the arm judges. */
  readonly scalarOperators: ReadonlySet<string>;
  /** The operators each of whose MEMBERS the arm judges. */
  readonly listOperators: ReadonlySet<string>;
  /** The comparand as the verdict leaves it — narrowed or unchanged — or a thrown refusal. */
  readonly judge: (member: string, declaredType: string, comparand: unknown, path: string) => unknown;
}

/** A plain object: a filter node or an operator map, never a comparand (a `Date` is data). */
function isPlainFilterNode(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * The member reader for {@link judgedComparands}: the declared type the
 * host's `declaredFieldType` hook answers for the column `target` resolves a
 * member to — the same (object, column) every other declared-type question in
 * this compiler asks (the datetime lowering, the text-operator constant,
 * `$empty`). `null` when the host wired no hook: "cannot answer, do not block",
 * the tiering every such hook here takes.
 */
function memberDeclaredType(
  ctx: StrategyContext,
  target: (member: string) => { object: string; field: string },
): MemberDeclaredType | null {
  const declared = (ctx as DatasetScopedStrategyContext).declaredFieldType;
  if (typeof declared !== 'function') return null;
  return (member) => {
    const { object, field } = target(member);
    return declared.call(ctx, object, field);
  };
}

/**
 * One comparand at a judged position on a boolean column, by the spec's
 * verdict: the boolean an accepted spelling names, the comparand unchanged, or
 * a refusal in the `where` door's envelope (`invalidFilterError`,
 * `INVALID_FILTER` / 400) carrying the spec's sentence.
 */
function judgedBooleanComparand(member: string, declaredType: string, comparand: unknown, path: string): unknown {
  const verdict = booleanComparandDoorVerdict({ type: declaredType }, comparand);
  if (verdict.verdict === 'narrows') return verdict.value;
  if (verdict.verdict !== 'door-refusal') return comparand;
  throw invalidFilterError(
    `[analytics] ${booleanComparandRefusalMessage({ field: member, declaredType, path, value: comparand, form: verdict.form })}`,
  );
}

/**
 * [#21426] One comparand at a judged position on a number column, by the
 * spec's verdict: the number a numeric string denotes (so the statement binds
 * what the engine door hands its driver — `12`, never `"12"`), the comparand
 * unchanged, or a refusal in the same envelope as the boolean arm's
 * (`invalidFilterError`, `INVALID_FILTER` / 400) carrying the spec's sentence.
 * Every position this compiler compiles is bound by the driver (a measure's
 * own `filter` too, inside its conditional aggregate), so the sentence takes
 * the spec's default, driver-bound reading.
 */
function judgedNumberComparand(member: string, declaredType: string, comparand: unknown, path: string): unknown {
  const verdict = numberComparandDoorVerdict({ type: declaredType }, comparand);
  if (verdict.verdict === 'narrows') return verdict.value;
  if (verdict.verdict !== 'door-refusal') return comparand;
  throw invalidFilterError(
    `[analytics] ${numberComparandRefusalMessage({ field: member, declaredType, path, value: comparand, form: verdict.form })}`,
  );
}

/** [#21426] The number arm: the numeric class (`NUMBER_COMPARAND_DOOR_JUDGED_TYPES`), by its spec's field verdict. */
const NUMBER_ARM: ComparandArm = {
  judges: (type) => numberComparandFieldVerdict({ type }) === 'judged',
  scalarOperators: new Set(NUMBER_COMPARAND_DOOR_SCALAR_OPERATORS),
  listOperators: new Set(NUMBER_COMPARAND_DOOR_LIST_OPERATORS),
  judge: judgedNumberComparand,
};

/** [#21376] The boolean arm: the boolean class, by its spec's field verdict. */
const BOOLEAN_ARM: ComparandArm = {
  judges: (type) => booleanComparandFieldVerdict({ type }) === 'judged',
  scalarOperators: new Set(BOOLEAN_COMPARAND_DOOR_SCALAR_OPERATORS),
  listOperators: new Set(BOOLEAN_COMPARAND_DOOR_LIST_OPERATORS),
  judge: judgedBooleanComparand,
};

/**
 * The arm that judges a column of `declaredType`, or `null`. The two classes
 * are disjoint (a column is a number or a boolean, never both), so at most one
 * arm answers — the engine walk's own order, number first. A `formula`
 * reaches here with no `returnType` (the host relays none) and is `deferred`
 * by both verdicts, as the spec defers one; never a list here.
 */
function comparandArmFor(declaredType: string): ComparandArm | null {
  if (NUMBER_ARM.judges(declaredType)) return NUMBER_ARM;
  if (BOOLEAN_ARM.judges(declaredType)) return BOOLEAN_ARM;
  return null;
}

/** One judged member's constraint, `{ amount: <spec> }`, with its comparands judged by `arm`. Copy-on-write. */
function narrowedFieldSpec(arm: ComparandArm, member: string, declaredType: string, spec: unknown, path: string): unknown {
  // Not filter structure: the implicit-equality comparand.
  if (!isPlainFilterNode(spec)) return arm.judge(member, declaredType, spec, path);
  // A `{ $field }` reference is not a literal, and a plain object with no `$`
  // key is not a verdict's subject — each is left for the face that owns it.
  if (typeof spec.$field === 'string' || !Object.keys(spec).some((k) => k.startsWith('$'))) return spec;
  let out: Record<string, unknown> | undefined;
  for (const [op, comparand] of Object.entries(spec)) {
    if (arm.scalarOperators.has(op)) {
      const judged = arm.judge(member, declaredType, comparand, `${path}.${op}`);
      if (judged !== comparand) (out ??= { ...spec })[op] = judged;
      continue;
    }
    if (!arm.listOperators.has(op) || !Array.isArray(comparand)) continue;
    let members: unknown[] | undefined;
    comparand.forEach((value, index) => {
      const judged = arm.judge(member, declaredType, value, `${path}.${op}[${index}]`);
      if (judged !== value) (members ??= [...comparand])[index] = judged;
    });
    if (members) (out ??= { ...spec })[op] = members;
  }
  return out ?? spec;
}

/**
 * The lowered condition with every comparand on a declared boolean or number
 * column judged by its arm ({@link comparandArmFor}): through `$and`, `$or`
 * and `$not`, at every member key (another `$` key at node level is not a
 * member), at each arm's spec positions. A member is judged at the column it
 * binds against, so the cube-qualified spelling (`<cube>.amount`) and a
 * relationship path (the related object's declared column) are judged at
 * their column too. Copy-on-write: a subtree nothing narrowed is returned by
 * reference, so a filter the dataset registry holds is never edited.
 */
function narrowComparands(node: unknown, typeOf: MemberDeclaredType, path: string, depth = 0): unknown {
  if (depth > 32 || !isPlainFilterNode(node)) return node;
  let out: Record<string, unknown> | undefined;
  for (const [key, value] of Object.entries(node)) {
    const here = `${path}.${key}`;
    let next: unknown = value;
    if (key === '$and' || key === '$or') {
      if (!Array.isArray(value)) continue;
      let arms: unknown[] | undefined;
      value.forEach((arm, index) => {
        const walked = narrowComparands(arm, typeOf, `${here}[${index}]`, depth + 1);
        if (walked !== arm) (arms ??= [...value])[index] = walked;
      });
      if (arms) next = arms;
    } else if (key === '$not') {
      next = narrowComparands(value, typeOf, here, depth + 1);
    } else {
      if (key.startsWith('$')) continue;
      const declaredType = typeOf(key);
      if (declaredType === undefined) continue;
      const arm = comparandArmFor(declaredType);
      if (!arm) continue;
      next = narrowedFieldSpec(arm, key, declaredType, value, here);
    }
    if (next !== value) (out ??= { ...node })[key] = next;
  }
  return out ?? node;
}

/**
 * `source` (a `{ where }` carrier, as {@link normalizeAnalyticsFilterTree}
 * takes it) with the spec's boolean and number verdicts applied to its
 * lowered condition: `source` itself when nothing narrows (or the host cannot
 * answer), else a `{ where }` carrying the narrowed condition. A refusal is
 * thrown.
 *
 * The condition is lowered by `lowerAnalyticsWhere` — the shared comparand
 * faces' door, which refuses what it refuses first, in its own words — and
 * `normalizeAnalyticsFilterTree` lowers the narrowed condition again: the
 * faces are idempotent on their own output.
 */
function judgedComparands(source: unknown, typeOf: MemberDeclaredType | null): unknown {
  if (!typeOf) return source;
  const condition = lowerAnalyticsWhere(source);
  if (!condition) return source;
  const judged = narrowComparands(condition, typeOf, 'where');
  return judged === condition ? source : { where: judged };
}

/** The joins a statement carries, each `ON` with its object's read scope. */
function joinsSql(joins: StatementJoins, joinScopes: JoinScopes, joinConditions: ReadonlyMap<string, string>): string {
  return Array.from(joins, ([alias, join]) => {
    // Every compile walks the same members, so this is our own drift, never
    // the caller's: a join whose object nobody scoped is not run.
    if (!joinScopes.has(alias)) throw new Error(`[NativeSQLStrategy] join "${alias}" was registered after the read scopes were resolved.`);
    const condition = joinConditions.get(alias);
    return condition ? `${join.sql} AND (${condition})` : join.sql;
  }).join(' ');
}

/** The window the group count is answered by: `COUNT(*) OVER ()` over the grouped statement. */
const GROUP_COUNT_WINDOW_SQL = `COUNT(*) OVER () AS "${ANALYTICS_GROUP_COUNT_COLUMN}"`;

/**
 * [query_dataset totalGroups] The statement's projection, with the group-count
 * window appended when `query` carries a count request
 * (`dataset-group-count.ts`) AND a window to count past, `dialect` parses the
 * window, and no selected member already answers under its column. Otherwise
 * the projection as compiled. A statement with no window needs none: every
 * group it forms comes back, and the request is answered from the rows.
 */
function countedGroupsSql(query: AnalyticsQuery, dialect: AnalyticsSqlDialect, selectClauses: string[]): string[] {
  if (!groupCountRequestOf(query) || !hasWindow(query) || !GROUP_COUNT_DIALECTS.has(dialect)) return selectClauses;
  if (selectClauses.some((clause) => clause.endsWith(` AS "${ANALYTICS_GROUP_COUNT_COLUMN}"`))) return selectClauses;
  return [...selectClauses, GROUP_COUNT_WINDOW_SQL];
}

/**
 * NativeSQLStrategy — Priority 1
 *
 * Pushes the analytics query down to the database as a native SQL statement.
 * This is the most efficient path and is preferred whenever the backing driver
 * supports raw SQL execution (e.g. Postgres, MySQL, SQLite).
 *
 * `resolveMeasureSql` used to answer `COUNT(*)` to three different questions it
 * could not otherwise answer — an undeclared measure, a custom-SQL-expression
 * metric type, and an unrecognised type. All three returned a plausible number
 * for a query that asked for something else. They now throw; see that method
 * (#4157). The expression metric types, once emitted verbatim here, were
 * retired from the spec (#21000) and are refused with the rest.
 */
export class NativeSQLStrategy implements AnalyticsStrategy {
  readonly name = 'NativeSQLStrategy';
  readonly priority = 10;

  canHandle(query: AnalyticsQuery, ctx: StrategyContext): boolean {
    if (!query.cube) return false;
    // This strategy groups by the raw column expression (`GROUP BY <col>`) and
    // emits no `date_trunc` — it cannot bucket a date dimension to a coarser
    // granularity, nor resolve buckets on a non-UTC calendar. When the query
    // asks for granularity bucketing we therefore DECLINE so the lower-priority
    // ObjectQLStrategy handles it via `engine.aggregate` (native date_trunc when
    // UTC-safe, else uniform in-memory bucketing). Without this, a date-bucketed
    // query silently grouped by the raw timestamp — one bucket per row — and a
    // non-UTC reference timezone was ignored entirely (ADR-0053 Phase 2, #1982).
    if (query.timeDimensions?.some((td) => !!td.granularity)) return false;
    // ADR-0062 D6 — DECLINE federated (external-datasource) objects. This
    // strategy hand-compiles `FROM "<object>"` and bare column references, which
    // bypass the driver's physical-table resolution (`external.remoteName` /
    // `remoteSchema` / `columnMap`) and would query the WRONG table. Routing the
    // query to the lower-priority ObjectQL aggregate path keeps it correct —
    // that path goes through the driver's `getBuilder` (#2138/#2149). Applies to
    // the base object AND any joined object (a join would also hit the wrong
    // table). Until native-SQL learns the driver's resolution, "disabled" beats
    // "silently wrong".
    if (typeof ctx.isExternalObject === 'function') {
      const cube = ctx.getCube(query.cube);
      if (cube) {
        if (ctx.isExternalObject(this.extractObjectName(cube))) return false;
        const joinTargets = cube.joins ? Object.values(cube.joins) : [];
        for (const j of joinTargets) {
          const joinedObject = (j as { name?: string })?.name;
          if (joinedObject && ctx.isExternalObject(joinedObject)) return false;
        }
      }
    }
    // ── [#7598] DECLINE a `{ $field }` cross-field comparison ───────────────
    //
    // ## The maintainer ruling this implements (2026-08-12, Q1 = B)
    //
    // 「`NativeSQLStrategy.canHandle` 对携带 `$field` 的 `where` / read scope
    //   **decline**,落回 ObjectQL/engine 路径,由 driver 用它自有的 metadata 强制
    //   全部四条 #5222 裁定 —— 安全规则只存在一处,不复制、不新增
    //   `StrategyContext` 钩子、不动 `packages/spec`。⚠️ canHandle 依据 filter
    //   内容路由是新行为 —— 认可并接受,实现时在 canHandle 处注释记录本裁定。」
    //
    // (Q1 = B; option A — `StrategyContext.getDeclaredFields` / `getTenantColumn`
    // hooks plus a SECOND implementation of the four rulings inside this package
    // — was explicitly rejected: it builds an enumeration surface with no
    // measured consumer, and its fallback when a host omits a hook is either
    // "refuse" or "skip the check", and skipping the check is the defect #7598
    // exists to close. Q2 = A: `read-scope-sql`'s envelope is untouched.)
    //
    // ## What is new here, and why it is sound
    //
    // Every other decline above turns on the query's SHAPE (a granularity, a
    // federated object). This one turns on filter CONTENT, which is new
    // behaviour for `canHandle` — named as such in the ruling and accepted
    // there. It is the same mechanism ADR-0062 D6 already uses one branch up:
    // when this strategy cannot compile something CORRECTLY, routing to the
    // lower-priority ObjectQL path is better than compiling it anyway. What it
    // cannot compile correctly here is a column-to-column comparison, because
    // the four #5222 rulings (same-table columns only, declared-only
    // enumeration, tenant-isolation column forbidden on BOTH sides, same
    // comparison class) each turn on metadata `StrategyContext` does not expose
    // — an object's declared field set, its declared types, its
    // tenant-isolation column. `driver-sql` reads all four out of its own
    // `initObjects` capture, so declining puts the query in front of the one
    // component that can enforce them, instead of enforcing them twice.
    //
    // ## Both inputs, because a read scope is not the caller's `where`
    //
    // The caller's `where` and the RLS read scope are separate producers and
    // either can carry a reference — `compileCelToFilter` emits `{ $field }`
    // for a field-to-field comparison in an ADMIN-authored CEL rule, which is
    // the read-scope half and the one #5041 measured. The scopes of the JOINED
    // objects are read too, for the same reason `generateSql` injects them:
    // `applyReadScope` would compile each of them through `read-scope-sql`.
    //
    // `lowerAnalyticsWhere` rather than `query.where` raw, so the authored
    // ARRAY sugar (`['amount', '=', { $field: 'budget' }]`) is seen after
    // `parseFilterAST` has lowered it (#7597). A THROW from that lowering is
    // not this gate's to answer — the filter is malformed either way and
    // `normalizeAnalyticsFilterTree` refuses it a moment later with the message
    // and envelope it has always had — so it is caught and read as "no
    // reference found".
    if (this.carriesCrossFieldComparison(query, ctx)) return false;
    // ── [#8690] DECLINE an uninterpretable TEMPORAL comparand ───────────────
    //
    // ## The maintainer ruling this implements (2026-08-15, option B)
    //
    // > refuse the uninterpretable temporal comparand at the ObjectQL engine's
    // > single filter collection point … Includes the measured gap:
    // > `NativeSQLStrategy.canHandle` must **decline** an uninterpretable
    // > temporal comparand so raw-SQL paths fall through to the engine door.
    //
    // The refusal itself is NOT here and must not be: judging "can this column
    // read this comparand" needs the field's declared TYPE, which only the
    // engine's filter collection point holds (this package depends on no
    // driver and carries no field map). What is here is the ROUTING half —
    // without it a raw-SQL deployment binds `WHERE col >= 'last_30_days'`
    // directly, never reaches the door, and keeps answering 200 with zero rows.
    //
    // Same mechanism, same direction, as the two declines above and the #7598
    // one below it: when this strategy cannot serve something CORRECTLY,
    // routing to the lower-priority ObjectQL path beats compiling it anyway.
    // Content-based rather than shape-based, which #7598's ruling already
    // named as new-but-accepted behaviour for `canHandle`.
    //
    // ⚠️ Deliberately NO fail-closed backstop at the emitter, unlike #7598's.
    // There the routing gate's failure mode was a NEW wrong answer (a bound
    // `{"$field":…}` object); here a missed decline degrades to exactly
    // today's behaviour, and a throw at the emitter would answer 500 for a
    // filter the engine door answers 400 for — two envelopes for one mistake,
    // which is the drift this card exists to remove.
    if (this.carriesUninterpretableTemporalComparand(query, ctx)) return false;
    // ── [#20887] DECLINE the nested-relation form ─────────────────────────
    //
    // `{ relation: { field: value } }` is served by the ENGINE (#20802's
    // ruling, lowered at the #5930 seam): the related object is read AS THE
    // CALLER — its row scope AND its field permissions — and a match past the
    // engine's cap is refused, never truncated. This strategy compiles SQL
    // itself and can do neither without a second copy of that rule (it holds no
    // field permissions and reads no related object), which is what it used to
    // do instead: flatten the form to a dotted member and LEFT JOIN the related
    // table, filtering by a field the caller may not read and bounded by
    // nothing. So it declines, and the query routes to the ObjectQL strategy,
    // which hands the form to the engine as written. The mechanism of the
    // #7598 decline above, for the same reason — one rule, in one place. Every
    // filter a caller or a dataset writes is read (see
    // {@link nestedRelationConditionIn}); a READ SCOPE is not, deliberately —
    // it is a policy this strategy compiles to SQL, and that compile keeps its
    // fail-closed refusal of the form (`read-scope-sql.ts`). The DOTTED member
    // (`account.region`) is a cube member, not this form, and stays here.
    if (this.nestedRelationConditionIn(query, ctx)) return false;
    // ── [#20987] DECLINE a JSON function on a dialect nobody named ──────────
    //
    // The seat's decision on #20987 (5927023075, option A). A `$contains` /
    // `$notContains` on a field declared multi-valued or JSON-stored is a
    // MEMBERSHIP test, and `$empty` on a multi-valued one tests for the empty
    // list. All three compile to a JSON function that differs per SQL dialect,
    // and on the `'unknown'` dialect this strategy has none to emit: its
    // emitters refuse there, the read scope with `READ_SCOPE_COMPILE_FAILED` /
    // 500 and the `where` with `INVALID_FILTER` / 400, rather than read the
    // stored JSON text as a substring.
    //
    // Those refusals fire at COMPILE time, and `'unknown'` is also what a
    // NON-SQL datasource (memory, mongodb) answers. There the plugin's raw-SQL
    // bridge would have answered `RAW_SQL_UNSUPPORTED` at EXECUTE time and
    // `AnalyticsService` would have handed the query to the ObjectQL strategy,
    // whose engine answers membership. The compile-time refusal preempted that
    // hand-off and refused a query the platform answers. So the query routes
    // here instead, before anything compiles: the mechanism of the declines
    // above, for the same reason. The engine answers through its own driver;
    // with no ObjectQL bridge nothing can answer and the query is refused,
    // fail-closed. The emitters' refusals stay as the backstop. See
    // {@link jsonConstructOnUnknownDialectIn}.
    if (this.jsonConstructOnUnknownDialectIn(query, ctx)) return false;
    // ── [#21080] DECLINE an object an engine middleware is registered for ──
    //
    // Triage's ruling on #21080 (5925681388): 「The engine answers, read-only,
    // whether an object carries an engine middleware registered for that
    // object … The native-SQL strategy's `canHandle` declines such an
    // object. The declined query routes to the ObjectQL strategy, and the
    // engine's middlewares run.」 ⛔ No per-object list here, ⛔ no gate
    // registers twice.
    //
    // This strategy executes raw SQL through the driver, so no engine
    // operation runs and no engine middleware does. It applies the security
    // service's object admission and read filter (`read-admission.ts`,
    // `read-scope-sql.ts`) and nothing else, and the per-object read gates
    // live in the engine as middlewares: a member admitted to such an object
    // read grouped results and counts over rows the engine never serves it.
    // Declining hands the query to the ObjectQL strategy, which hands it to
    // the engine with the caller's context. The mechanism of the declines
    // above, for the same reason: what this strategy cannot serve as the
    // engine would, the engine serves.
    //
    // ⚠️ It FAILS CLOSED, unlike the "cannot answer, do not block" hooks: an
    // `undefined` answer (no engine, or one without the member) declines
    // too. A gate this strategy cannot see is not one it may skip. The cost
    // is the native fast path for every gated object, and on an engine that
    // cannot answer, for every object. See {@link readsObjectWithEngineMiddleware}.
    if (this.readsObjectWithEngineMiddleware(query, ctx)) return false;
    // ── [ADR-0139 D6] DECLINE a read scope carrying the engine's leaf ──────
    //
    // A `controlled_by_parent` object's read scope carries the engine's
    // `ReadableIds` leaf over its master — "the ids of the master this caller
    // may read" — since the security service's derivation answers it in
    // place of a pre-resolved id list (the id list answered 500 past the
    // dialect's bind limit, and this strategy bound it as `IN ($1, …)`). The
    // leaf is composed only at the engine's executor boundary, from the
    // security service's own `canReadObject` / `getReadFilter` of the master,
    // recursively for a master chain; this strategy runs raw SQL through the
    // driver and composes nothing, and `compileScopedFilterToSql` refuses the
    // leaf by name. So the query routes to the ObjectQL strategy, whose
    // `withReadScope` admits the leaf and hands it to `engine.aggregate`,
    // where it composes as it does on a find. The content-based decline the
    // #7598 ruling accepted for a `{ $field }` comparand, for the same
    // reason: one owner of the composition, no second copy here. Every object
    // the statement scopes is read, as the cross-field decline reads them.
    if (this.readScopeCarriesReadableIds(query, ctx)) return false;
    // ── [ADR-0155 D4, Q2 as ruled] DECLINE a share-grant leaf of D4's classes ─
    //
    // A read scope may carry the engine-internal fixed-read leaf
    // (`SharedRecordIds`) as the `$in` comparand of `id`, and Q2 ruled that
    // this strategy compiles it (`compileScopedFilterToSql` emits its
    // subquery). Where either of D4's two classes applies (the object bound to
    // another datasource than the leaf's inner table, or a middleware or find
    // hook registered for that table by name), the subquery would read the
    // wrong database or read around the registration, so the query declines
    // to the ObjectQL strategy before anything compiles, and the engine's seam
    // gives the class its answer. The class is the seam's recognition, asked
    // through the host (`fixedReadLeafClassOf`); ⛔ no second copy here. It
    // FAILS CLOSED like the middleware decline: no hook, an `undefined`
    // answer, a throw, and a dialect this compiler cannot name decline too.
    // See {@link readScopeCarriesUncompilableFixedReadLeaf}.
    if (this.readScopeCarriesUncompilableFixedReadLeaf(query, ctx)) return false;
    // ── [#25778] DECLINE a duration measure on a dialect nobody named ──────
    //
    // A dataset duration measure is the time between two `datetime` columns of
    // a row, and the difference of two instants is spelled per dialect
    // (`duration-measure-sql.ts`); on `'unknown'` there is no spelling to
    // emit. Declined here, before anything compiles, as the JSON-function
    // decline above is: the query routes on, and the service refuses a
    // duration measure no native statement serves, with the reason.
    if (this.durationMeasureOnUnknownDialectIn(query, ctx)) return false;
    // ── [#29304] DECLINE a grouped dimension over a VIRTUAL field ──────────
    //
    // A `formula` is computed on read: no table stores a column for it, so the
    // `GROUP BY calc` this strategy compiles reached the database as a column
    // that does not exist and answered `DATABASE_ERROR` / 500, where the engine
    // refuses the same group key `INVALID_FIELD` / 400 at its position with the
    // store-the-value remedy (`@objectstack/objectql`'s
    // `assertGroupByTargetsAreStored`). The mechanism of the declines above:
    // what this strategy cannot serve as the engine would, the engine serves —
    // here, refuses — so the query routes to the ObjectQL strategy and every
    // composition answers one refusal. Only a GROUPED member is judged: a
    // `dimensions` entry (a bucketed `timeDimensions` entry already declines
    // above). A stored dimension, and a query that groups by no virtual field,
    // stay here. See {@link groupsByVirtualField}.
    if (this.groupsByVirtualField(query, ctx)) return false;
    // ── [#46536] DECLINE a path through a relationship that holds several ──
    //
    // The join compares the stored list with one id, so a `multiple: true`
    // lookup reached no record and every measure under such a path answered as
    // if there were none. The engine reads "one of them satisfies the
    // condition", and refuses what it cannot answer.
    if (this.joinsThroughSeveral(query, ctx)) return false;
    const caps = ctx.queryCapabilities(query.cube);
    return caps.nativeSql && typeof ctx.executeRawSql === 'function';
  }

  /**
   * [ADR-0139 D6] Does the read scope of any object this statement scopes
   * carry the engine's `ReadableIds` leaf? See the decline at
   * {@link canHandle}. The objects are the set the door scoped
   * (`readScopedObjects`), or the cube's base object and declared joins for a
   * context built without it, as {@link crossFieldComparisonIn} reads them. A
   * context with no `getReadScope` scopes nothing and carries no leaf.
   */
  private readScopeCarriesReadableIds(query: AnalyticsQuery, ctx: StrategyContext): boolean {
    if (typeof ctx.getReadScope !== 'function') return false;
    const cube = query.cube ? ctx.getCube(query.cube) : undefined;
    if (!cube) return false;
    const scoped = (ctx as DatasetScopedStrategyContext).readScopedObjects;
    const objects = scoped
      ? [...scoped]
      : [this.extractObjectName(cube), ...Object.keys(cube.joins ?? {}).map((alias) => cube.joins?.[alias]?.name ?? alias)];
    return this.statementReadsOneOf(query, ctx, cube, objects.filter((object) => findReadableIdsLeaf(ctx.getReadScope!(object)) !== null));
  }

  /**
   * [ADR-0155 D4] Does the read scope of any object this statement scopes carry
   * a fixed-read leaf this strategy may not compile? See the decline at
   * {@link canHandle}. The objects are the ones {@link readScopeCarriesReadableIds}
   * reads. Every leaf in a scope is asked about, wherever it sits: one out of
   * position is not declined here, and `compileScopedFilterToSql` refuses it in
   * ADR-0139 D3's envelope, as the engine would.
   */
  private readScopeCarriesUncompilableFixedReadLeaf(query: AnalyticsQuery, ctx: StrategyContext): boolean {
    if (typeof ctx.getReadScope !== 'function') return false;
    const cube = query.cube ? ctx.getCube(query.cube) : undefined;
    if (!cube) return false;
    const scoped = (ctx as DatasetScopedStrategyContext).readScopedObjects;
    const objects = scoped
      ? [...scoped]
      : [this.extractObjectName(cube), ...Object.keys(cube.joins ?? {}).map((alias) => cube.joins?.[alias]?.name ?? alias)];
    const classOf = (ctx as DatasetScopedStrategyContext).fixedReadLeafClassOf;
    return this.statementReadsOneOf(query, ctx, cube, objects.filter((object) => {
      const leaves = fixedReadLeavesIn(ctx.getReadScope!(object));
      if (leaves.length === 0) return false;
      // The subquery's blank-id guard is spelled per dialect (Oracle stores
      // `''` as NULL); a dialect this compiler cannot name is declined.
      if (sqlDialectFor(ctx, object) === 'unknown') return true;
      if (typeof classOf !== 'function') return true;
      return leaves.some((leaf) => {
        try {
          return classOf.call(ctx, leaf) !== null;
        } catch {
          return true;
        }
      });
    }));
  }

  /**
   * [#29304] Does a `dimensions` entry of this query resolve to a column the
   * host declares VIRTUAL (the spec's `isVirtualSearchField`: `formula`)? See
   * the decline at {@link canHandle}. Each member resolves to the (object,
   * column) {@link resolveStorageTarget} gives the compiler — the object a
   * relationship path's last hop reaches for a dotted one — and is asked of the
   * host's `declaredFieldType`. An expression `sql`, a member that does not
   * resolve, and a host that wired no field types are not judged: "cannot
   * answer, do not block", the tiering every such hook here takes.
   */
  private groupsByVirtualField(query: AnalyticsQuery, ctx: StrategyContext): boolean {
    const declared = (ctx as DatasetScopedStrategyContext).declaredFieldType;
    if (typeof declared !== 'function') return false;
    const cube = query.cube ? ctx.getCube(query.cube) : undefined;
    if (!cube) return false;
    const baseTable = this.extractObjectName(cube);
    const referenceOf = relationshipReferenceOf(ctx);
    return (query.dimensions ?? []).some((member) => {
      let target: { object: string; field: string };
      try {
        target = this.resolveStorageTarget(cube, member, baseTable, referenceOf);
      } catch {
        return false;
      }
      const type = declared.call(ctx, target.object, target.field);
      return type !== undefined && isVirtualSearchField({ type } as never);
    });
  }

  /**
   * [#46536] Does a relationship path this statement would join walk a field
   * the host declares to hold several records? See the decline at
   * {@link canHandle}. Every member the compiler resolves is read: dimensions,
   * time dimensions, measures, and the keys of the `where`, the dataset's own
   * filter and each requested measure's. A host that declares no value shapes
   * is not judged.
   */
  private joinsThroughSeveral(query: AnalyticsQuery, ctx: StrategyContext): boolean {
    const shapeOf = (ctx as DatasetScopedStrategyContext).declaredValueShape;
    const cube = query.cube ? ctx.getCube(query.cube) : undefined;
    if (!cube || typeof shapeOf !== 'function') return false;
    let where: unknown = null;
    try {
      where = lowerAnalyticsWhere(query);
    } catch {
      // Refused downstream, with its own message.
    }
    const datasetScope = (ctx as DatasetScopedStrategyContext).getDatasetScope?.(query.cube!);
    const measures = query.measures ?? [];
    const filters = [where, datasetScope?.filter, ...measures.map((m) => scopedMeasureFilter(datasetScope, m, cube.name))];
    const paths = [
      ...(query.dimensions ?? []).map((m) => this.lookupMember(cube, m, 'dimension')?.sql ?? m),
      ...measures.map((m) => this.lookupMember(cube, m, 'measure')?.sql ?? ''),
      ...[...(query.timeDimensions ?? []).map((td) => td.dimension), ...filters.flatMap(filterFieldNames)]
        .map((m) => this.lookupFilterMember(cube, m)?.sql ?? m),
    ];
    const baseTable = this.extractObjectName(cube);
    const referenceOf = relationshipReferenceOf(ctx);
    return paths.some((path) =>
      IDENTIFIER_PATH.test(path) &&
      relationshipHoldingSeveral(cube, baseTable, path, referenceOf, shapeOf.bind(ctx)) !== undefined);
  }

  /**
   * [#25778] Does this query request a dataset duration measure on a base
   * object whose SQL dialect the host cannot name? See the decline at
   * {@link canHandle}. A duration reads two columns of the base object, so
   * the base object's dialect is the one asked.
   */
  private durationMeasureOnUnknownDialectIn(query: AnalyticsQuery, ctx: StrategyContext): boolean {
    const cube = query.cube ? ctx.getCube(query.cube) : undefined;
    if (!cube) return false;
    const durations = (ctx as DatasetScopedStrategyContext).getDatasetScope?.(query.cube!)?.measureDurations;
    if (!(query.measures ?? []).some((measure) => durationMeasureIn(durations, measure, cube.name))) return false;
    return !hasDurationSql(sqlDialectFor(ctx, this.extractObjectName(cube)));
  }

  /**
   * [#21080] Does this query read an object the engine holds a middleware
   * for — or one it cannot answer about? See the decline at {@link canHandle}.
   *
   * The objects are the ones the statement reads: the set the door admitted
   * and scoped (`readScopedObjects` — the base object, every declared join and
   * every object a relationship path reaches), or, for a context built
   * without that set, the cube's base object and declared joins, as
   * {@link crossFieldComparisonIn} reads them. Each is asked of the context's
   * `hasObjectMiddleware`; `true` and `undefined` both decline, where the
   * statement reads the object ({@link statementReadsOneOf}).
   *
   * A context with no hook asks nothing: it is one a host built without the
   * engine's answer, and `AnalyticsService` says so once when it wires raw SQL.
   */
  private readsObjectWithEngineMiddleware(query: AnalyticsQuery, ctx: StrategyContext): boolean {
    const scopedCtx = ctx as DatasetScopedStrategyContext;
    if (typeof scopedCtx.hasObjectMiddleware !== 'function') return false;
    const cube = query.cube ? ctx.getCube(query.cube) : undefined;
    if (!cube) return false;
    const objects = scopedCtx.readScopedObjects
      ? [...scopedCtx.readScopedObjects]
      : [this.extractObjectName(cube), ...Object.keys(cube.joins ?? {}).map((alias) => cube.joins?.[alias]?.name ?? alias)];
    return this.statementReadsOneOf(query, ctx, cube, objects.filter((object) => scopedCtx.hasObjectMiddleware!(object) !== false));
  }

  /**
   * [#47749] Does the statement of this query read one of `objects`, the ones
   * only the engine may serve? A join the dataset declares and the query never
   * walks is in the set the door scoped and in no statement (joins are
   * registered by the member that walks them, {@link compileStatement}), so it
   * declines nothing: no row of it is read.
   *
   * The joins are the compiler's own, from the compile it runs first. It fails
   * closed: a query that does not compile, and one that reads an SQL expression,
   * whose tables no join names, count as reading every object of `objects`.
   */
  private statementReadsOneOf(query: AnalyticsQuery, ctx: StrategyContext, cube: Cube, objects: readonly string[]): boolean {
    if (objects.length === 0) return false;
    if (objects.includes(this.extractObjectName(cube))) return true;
    try {
      const { joins } = this.compileClauses(query, ctx, cube, null);
      return joins.readsExpression || [...joins.values()].some((join) => objects.includes(join.object));
    } catch {
      return true;
    }
  }

  /**
   * [#20987] Would compiling this query need a JSON function on a datasource
   * whose SQL dialect the host cannot name? See the decline at
   * {@link canHandle}.
   *
   * Three operators need one on a declared field: `$contains` / `$notContains`
   * on a multi-valued or JSON-stored field (`isJsonStoredShape`, the population
   * `contains-membership-sql.ts` compiles membership for), and `$empty` on a
   * multi-valued one (the spec's `multi_value` row, `empty-operator-sql.ts`).
   * Each is judged per OBJECT, from the hooks those emitters ask (the host's
   * declared value shape and its dialect), so the decline fires where an
   * emitter's `'unknown'` refusal would and nowhere else.
   *
   * [#36168] A fourth refusal reads the same population on the caller's
   * `where`, the dataset's `filter` and the measures' `filter`s (not the read
   * scope, which `read-scope-sql.ts` compiles): an operator of
   * `JSON_COLUMN_INCOMPATIBLE_OPERATORS`, or implicit equality, on a JSON-stored
   * field (`json-column-comparison-refusal.ts`). It needs no JSON function, and
   * on a named dialect it refuses; on `'unknown'` the query is declined here
   * instead, so a non-SQL datasource keeps its engine's answer (`driver-memory`
   * refuses the same operators, and `driver-mongodb` answers them) rather than
   * meeting this compiler's refusal ahead of the hand-off.
   *
   * It reads every filter this strategy would compile through those emitters:
   * - the caller's `where`, lowered, plus the compiled dataset's own `filter`
   *   and the `filter` of each requested measure, as
   *   {@link nestedRelationConditionIn} reads them. Each member is resolved to
   *   its column's (object, field) by {@link resolveStorageTarget}, as
   *   `buildFilterClause` resolves it.
   * - the read scope of every object the statement scopes: the set the door
   *   resolved (`readScopedObjects`), or the cube's own objects for a context
   *   built without it, as {@link crossFieldComparisonIn} reads them.
   *
   * A member this cannot resolve is not judged. `generateSql` refuses it with
   * its own message.
   */
  private jsonConstructOnUnknownDialectIn(query: AnalyticsQuery, ctx: StrategyContext): boolean {
    const cube = query.cube ? ctx.getCube(query.cube) : undefined;
    if (!cube) return false;
    const baseTable = this.extractObjectName(cube);
    const referenceOf = relationshipReferenceOf(ctx);
    type Target = { object: string; field: string } | undefined;
    // `comparisons`: whether this filter is one `buildFilterClause` compiles,
    // and so meets the [#36168] comparison refusal (`'='` is implicit
    // equality). A read scope is not.
    const needsJson = (target: Target, op: string, comparisons: boolean): boolean => {
      if (!target) return false;
      const comparison = comparisons && (op === '=' || JSON_COLUMN_INCOMPATIBLE_OPERATORS.has(op));
      if (!comparison && op !== '$contains' && op !== '$notContains' && op !== '$empty') return false;
      const dialect = sqlDialectFor(ctx, target.object);
      if (comparison ? dialect !== 'unknown' : hasJsonMembershipSql(dialect)) return false;
      // [#36190] The comparison refusal's population, which the storing
      // driver's single-value media class joins.
      if (comparison) return whereComparisonColumnClass(ctx, target) !== undefined;
      const shape = declaredValueShapeResolver(ctx, target.object)?.(target.field);
      if (op === '$empty') return shape !== undefined && expandEmptyOperator(shape).arm === 'multi_value';
      return isJsonStoredShape(shape);
    };
    // One filter condition: `$and` / `$or` / `$not` recurse, and a field key
    // whose value is an operator object is judged operator by operator, one
    // whose value is a comparand as implicit equality. A plain object under a
    // field key is the nested-relation form, which its own decline above
    // routes.
    const carries = (node: unknown, targetOf: (key: string) => Target, comparisons = true): boolean => {
      if (!node || typeof node !== 'object' || Array.isArray(node)) return false;
      for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
        if (key === '$and' || key === '$or') {
          if (Array.isArray(value) && value.some((child) => carries(child, targetOf, comparisons))) return true;
          continue;
        }
        if (key === '$not') {
          if (carries(value, targetOf, comparisons)) return true;
          continue;
        }
        if (key.startsWith('$')) continue;
        if (!value || typeof value !== 'object' || Array.isArray(value) || value instanceof Date) {
          if (needsJson(targetOf(key), '=', comparisons)) return true;
          continue;
        }
        const ops = Object.keys(value as Record<string, unknown>);
        if (ops.length === 0 || !ops.every((op) => op.startsWith('$'))) continue;
        const target = targetOf(key);
        if (ops.some((op) => needsJson(target, op, comparisons))) return true;
      }
      return false;
    };
    const memberTarget = (member: string): Target => {
      try {
        return this.resolveStorageTarget(cube, member, baseTable, referenceOf);
      } catch {
        return undefined;
      }
    };
    let where: unknown = null;
    try {
      where = lowerAnalyticsWhere(query);
    } catch {
      // A `where` this compiler cannot even lower is refused downstream, with
      // its own message. Nothing to route.
    }
    if (carries(where, memberTarget)) return true;
    const datasetScope = query.cube
      ? (ctx as DatasetScopedStrategyContext).getDatasetScope?.(query.cube)
      : undefined;
    if (carries(datasetScope?.filter, memberTarget)) return true;
    for (const measure of query.measures ?? []) {
      if (carries(scopedMeasureFilter(datasetScope, measure, cube.name), memberTarget)) return true;
    }
    if (typeof ctx.getReadScope !== 'function') return false;
    const scoped = (ctx as DatasetScopedStrategyContext).readScopedObjects;
    const objects = scoped
      ? [...scoped]
      : [baseTable, ...Object.keys(cube.joins ?? {}).map((alias) => cube.joins?.[alias]?.name ?? alias)];
    return objects.some((object) => carries(ctx.getReadScope!(object), (field) => ({ object, field }), false));
  }

  /**
   * [#8690] Does the query's `where` compare a declared TIME dimension against
   * a value no temporal storage rule can read? See the ruling at
   * {@link canHandle}.
   *
   * The classification comes from the CUBE, the only metadata this package has:
   * a dimension declares `type: 'time'` (compiled from the dataset dimension's
   * `type: 'date'`), and {@link lookupMember} is the same resolution every other
   * member lookup in this strategy uses, so "the member the gate classified"
   * and "the member the compiler emits" cannot drift apart.
   *
   * A `time` dimension is read with the DATETIME rule — the permissive one of
   * the three. That is the right direction because this is a routing decision,
   * not a verdict: the engine door re-judges with the field's real declared
   * type and has the final say, so under-classifying an exotic spelling merely
   * leaves today's behaviour, while over-classifying would silently move a
   * working dashboard off the fast path. The comparands this card measured
   * (`last_30_days`, `not-a-date-at-all`) are unreadable under all three rules,
   * so the decline fires for them whichever backing type the dimension has.
   *
   * `lowerAnalyticsWhere` rather than `query.where` raw, so the authored ARRAY
   * sugar is seen after `parseFilterAST` has lowered it; a THROW from that
   * lowering is not this gate's to answer — the filter is malformed either way
   * and `normalizeAnalyticsFilterTree` refuses it a moment later with the
   * message and envelope it has always had.
   */
  private carriesUninterpretableTemporalComparand(
    query: AnalyticsQuery,
    ctx: StrategyContext,
  ): boolean {
    const cube = query.cube ? ctx.getCube(query.cube) : undefined;
    if (!cube) return false;
    let where: unknown = null;
    try {
      where = lowerAnalyticsWhere(query);
    } catch {
      return false;
    }
    if (!where) return false;
    return findUninterpretableTemporalMember(
      where,
      (member) => (this.lookupMember(cube, member, 'dimension')?.type === 'time' ? 'datetime' : null),
    ) !== null;
  }

  /**
   * [#7598] Does serving this query require the cross-field capability this
   * strategy declines? See the ruling recorded at {@link canHandle}.
   *
   * ⚠️ This and {@link assertNoCrossFieldComparison} read the SAME inputs
   * through the SAME detector, which is what makes the decline and the
   * fail-closed backstop unable to drift: a shape one of them recognises is a
   * shape the other recognises.
   */
  private carriesCrossFieldComparison(query: AnalyticsQuery, ctx: StrategyContext): boolean {
    return this.crossFieldComparisonIn(query, ctx) !== null;
  }

  private crossFieldComparisonIn(
    query: AnalyticsQuery,
    ctx: StrategyContext,
  ): { source: string; op: string; field: string; ref: string } | null {
    let where: unknown = null;
    try {
      where = lowerAnalyticsWhere(query);
    } catch {
      // A `where` this compiler cannot even lower is refused downstream, with
      // its own message. Nothing to route.
      return null;
    }
    const inWhere = findCrossFieldComparand(where);
    if (inWhere) return { source: 'the query\'s `where`', ...inWhere };

    if (typeof ctx.getReadScope !== 'function') return null;
    const cube = query.cube ? ctx.getCube(query.cube) : undefined;
    if (!cube) return null;
    // [#20933] The scopes the door resolved, over the set it resolved them for:
    // an object read through a relationship path carries its scope too, and a
    // reference in it declines the query exactly as one in a declared join's
    // does. The cube's own objects stand in only for a context built without
    // that set.
    const scoped = (ctx as DatasetScopedStrategyContext).readScopedObjects;
    const objects = scoped ? [...scoped] : [this.extractObjectName(cube)];
    if (!scoped) {
      for (const alias of Object.keys(cube.joins ?? {})) {
        objects.push(cube.joins?.[alias]?.name ?? alias);
      }
    }
    for (const objectName of objects) {
      const scope = ctx.getReadScope(objectName);
      if (scope === undefined || scope === null) continue;
      const inScope = findCrossFieldComparand(scope);
      if (inScope) return { source: `the read scope of "${objectName}"`, ...inScope };
    }
    return null;
  }

  /**
   * [#20887] The first nested-relation condition in a filter this strategy
   * would compile for `query` — or `null`. See the decline at {@link canHandle}.
   *
   * Every filter the caller or the dataset writes, as {@link generateSql}
   * compiles them: the caller's `where` (lowered, so the `FilterArray` spelling
   * is read as the object it lowers to), the compiled dataset's own `filter`,
   * and the `filter` of each REQUESTED measure (one it does not ask for is never
   * compiled).
   *
   * ⛔ NOT the read scope. A read scope is a policy, compiled to SQL here by
   * `compileScopedFilterToSql` — a synchronous string builder that holds the
   * caller's context for placeholders and no data engine, so it cannot read the
   * related object as the caller. It keeps its fail-closed refusal of the form
   * (`READ_SCOPE_COMPILE_FAILED` / 500, the policy withheld), in words that name
   * the route; routing the query away would trade that declared refusal for
   * whatever the next strategy answers, on a host that has none a generic fault.
   */
  private nestedRelationConditionIn(
    query: AnalyticsQuery,
    ctx: StrategyContext,
  ): { source: string; field: string; path: string } | null {
    let where: unknown = null;
    try {
      where = lowerAnalyticsWhere(query);
    } catch {
      // A `where` this compiler cannot even lower is refused downstream, with
      // its own message. Nothing to route.
    }
    const inWhere = findNestedRelationCondition(where);
    if (inWhere) return { source: 'the query\'s `where`', ...inWhere };

    const datasetScope = query.cube
      ? (ctx as DatasetScopedStrategyContext).getDatasetScope?.(query.cube)
      : undefined;
    const inScope = findNestedRelationCondition(datasetScope?.filter, 'filter');
    if (inScope) return { source: 'the dataset\'s own `filter`', ...inScope };
    for (const measure of query.measures ?? []) {
      const inMeasure = findNestedRelationCondition(scopedMeasureFilter(datasetScope, measure, query.cube), 'filter');
      if (inMeasure) return { source: `the \`filter\` of measure "${measure}"`, ...inMeasure };
    }
    return null;
  }

  /**
   * [#7598] The fail-closed backstop at the door that BINDS.
   *
   * ⚠️ **Unreachable by construction, and kept deliberately** — saying so
   * because #7598's brief asks that a refusal arm which has become unreachable
   * be named rather than left to be re-discovered. {@link canHandle} declines
   * every query this would fire on, and it declines using
   * {@link crossFieldComparisonIn} — the same walk over the same two inputs —
   * so `resolveStrategy` cannot hand this strategy a query carrying one.
   *
   * It is kept because of what the failure mode is if that ever stops being
   * true. The defect #7598 measured was not a missing error: it was a SILENT
   * BIND — `toSqlBindValue` JSON-stringifies the reference object, so the
   * statement compiled perfectly and compared a column against the text
   * `{"$field":"budget"}`, a value no row can hold. A routing gate that misses
   * a shape therefore degrades to a wrong ANSWER rather than to an error, and
   * that is the one class this package refuses to leave to a single guard
   * (Prime Directive #12 — refuse at the door, do not tolerate at the
   * consumer). One line, no measurable cost, and it turns a routing regression
   * into a loud refusal instead of an empty chart.
   *
   * Deliberately BARE — an undeclared 500, not `INVALID_FILTER` / 400 — for the
   * reason `buildFilterClauseSql`'s #5333 exit in `objectql-strategy.ts` gives
   * for the same class: the caller's filter is legal and is served on the
   * engine path, so an arrival here is drift between our own routing gate and
   * our own emitter. Billing the caller 400 for that would hide a platform bug
   * from 5xx alerting and tell a dashboard user to fix a filter that is fine.
   * Same tier as `resolveMeasureSql`'s unrecognised-`Metric.type` throw below.
   */
  private assertNoCrossFieldComparison(query: AnalyticsQuery, ctx: StrategyContext): void {
    const hit = this.crossFieldComparisonIn(query, ctx);
    if (!hit) return;
    const comparand = hit.ref === '$now'
      ? 'a now-anchored comparand { "$now": true, "addDays": … }'
      : `a field reference { "$field": "${hit.ref}" }`;
    throw new Error(
      `[native-sql-strategy] ${hit.source} carries ${comparand} under "${hit.op}" on "${hit.field}", which this strategy does not ` +
      `compile into a column-to-column comparison — it would BIND the reference object as the ` +
      `comparison's value and answer a wrong row set silently. \`canHandle\` declines such a ` +
      `query so it routes to the ObjectQL/engine path, whose driver compiles it and enforces the ` +
      `cross-field rules (declared same-table columns only, never the tenant-isolation column, one ` +
      `comparison class) with metadata it owns, so those rules are enforced in one place, next to ` +
      `the metadata they read; reaching this throw means the decline and this emitter ` +
      `stopped agreeing, which is our bug and must never degrade to a silent answer.`,
    );
  }

  async execute(query: AnalyticsQuery, ctx: StrategyContext): Promise<AnalyticsResult> {
    const { sql, params, reachedColumns } = this.compileStatement(query, ctx);
    const cube = ctx.getCube(query.cube!)!;
    const objectName = this.extractObjectName(cube);

    const rows = await ctx.executeRawSql!(objectName, sql, params);

    // [#21042, #15546 → #25907] A measure whose aggregate answers NULL over
    // nothing answers the identity the platform declares for it
    // (`emptyGroupValueFor`) IN the statement — `withEmptyGroupIdentity`, at the
    // measure's compile — never here: folded after the rows came back, the
    // `ORDER BY` and window had already placed and paged the NULL. The dataset
    // door's `DatasetExecutor` fill still runs after this and is idempotent on
    // an answered identity.
    // [#25778] A dataset duration measure is absent from the cube and carries
    // its aggregate in the dataset scope; its identity is answered in the
    // statement the same way (`resolveDurationMeasureSql`), and it answers a
    // number whatever its aggregate.
    const durations = (ctx as DatasetScopedStrategyContext).getDatasetScope?.(query.cube!)?.measureDurations;
    const durationOf = (member: string) => durationMeasureIn(durations, member, cube.name);

    // [#20889] A measure column `fields[]` declares `number` answers a number,
    // on every dialect. The SQL client hands an aggregate back as the wire type
    // of its expression: node-postgres parses `bigint` (`count`, `sum` over an
    // integer column) and `numeric` (`sum` / `avg` over the exact-decimal
    // column, `avg` over an integer one, `min` / `max` over a decimal one) to
    // STRINGS, mysql2 does the same for `DECIMAL`, and better-sqlite3 answers
    // numbers. `driver-sql`'s own `aggregate()` presents those answers
    // (#20335); this statement reaches the client through the host's raw-SQL
    // bridge instead, so it is presented here, with the same table and the same
    // presenter (`@objectstack/core`) — never a second coercion.
    //
    // Keyed on each measure's DECLARED aggregate function, never on whether a
    // value looks numeric: `count` / `count_distinct` / `sum` / `avg` answer a
    // number whatever the column held; `min` / `max` answer a value OF the
    // column, so they are presented only when that column is declared numeric
    // (`driver-sql`'s `readPresentationKind` rule), asked through
    // `declaredFieldType` on the object that declares the column
    // ({@link measureColumnOf}) — [#21129] for a relationship path, the object
    // its last hop reaches, as the statement joined it. A host that cannot
    // answer leaves the value as the client gave it. Rows are presented in
    // place, as the driver presents its own.
    const declaredType = (ctx as DatasetScopedStrategyContext).declaredFieldType;
    const referenceOf = relationshipReferenceOf(ctx);
    const recordKeyMeasures = new Set<string>();
    const numberMeasures = (query.measures ?? []).filter((member) => {
      if (durationOf(member)) return true;
      const measure = this.lookupMember(cube, member, 'measure');
      if (!measure?.type || !Object.prototype.hasOwnProperty.call(AGGREGATE_ANSWER_KIND, measure.type)) return false;
      if (AGGREGATE_ANSWER_KIND[measure.type as AggregationFunction] === 'number') return true;
      const target = measureColumnOf(cube, objectName, measure.sql, referenceOf);
      const sourceType = target && typeof declaredType === 'function'
        ? declaredType.call(ctx, target.object, target.field)
        : undefined;
      if (sourceType === undefined || !NUMERIC_VALUE_TYPES.has(sourceType)) return false;
      // The least or greatest record key is a key: see the group keys below.
      if (target?.field === 'id') recordKeyMeasures.add(member);
      return true;
    });
    // A group key is a raw column VALUE and takes its column's presentation, as
    // `driver-sql`'s `aggregate()` gives its own group keys: over an
    // exact-decimal column mysql2 and node-postgres hand it back as
    // `"90000.000000000000000000000000000000"`. Keyed on the column's
    // declaration ({@link aggregandColumnClass}), so a text column under a
    // dimension declared `number` keeps `'007'` on every dialect. A named
    // column the host has no declaration for is answered as stored, as the read
    // door answers it: `id` is such a column, and the key `'0010'` read as 10
    // names no record. Only an expression `sql`, which no column declares,
    // takes the dimension's own declared `number`, which `fields[]` publishes.
    //
    // A numeric `id`, the base object's or a joined one's, is a record key: past
    // 2^53 the nearest double is another record's key, so it takes the read
    // door's rule ({@link presentRecordKey}) and its drill-down reaches the row.
    const presenters = new Map<string, (value: unknown) => unknown>();
    for (const member of numberMeasures) presenters.set(member, recordKeyMeasures.has(member) ? presentRecordKey : presentAsNumber);
    for (const member of query.dimensions ?? []) {
      const dim = this.lookupMember(cube, member, 'dimension');
      const target = measureColumnOf(cube, objectName, dim?.sql ?? member, referenceOf);
      if (!target) {
        if (dim?.type === 'number') presenters.set(member, presentAsNumber);
        continue;
      }
      const columnClass = aggregandColumnClass(declaredValueShapeResolver(ctx, target.object)?.(target.field));
      if (columnClass !== 'fractional' && columnClass !== 'integral') continue;
      presenters.set(member, target.field === 'id' ? presentRecordKey : presentAsNumber);
    }
    if (presenters.size > 0 && Array.isArray(rows)) {
      for (const row of rows) {
        if (!row || typeof row !== 'object') continue;
        for (const [member, present] of presenters) {
          if (row[member] !== undefined) row[member] = present(row[member]);
        }
      }
    }

    // [#46536] After the presenters: the bucket's name is no value of the column.
    const unreached = new Set<string>();
    for (const row of Array.isArray(rows) ? rows : []) {
      for (const [dimension, column] of reachedColumns) {
        const reached = Number(row[column]);
        delete row[column];
        if (reached === REACHED.notReachedFirst || reached === REACHED.notReachedLast) {
          row[dimension] = RESTRICTED_BUCKET;
          unreached.add(dimension);
        }
      }
    }

    // [query_dataset totalGroups] The count the statement answered on every
    // row is taken off the rows before anyone reads them, and written to the
    // caller's request (`dataset-group-count.ts`). A statement with no
    // `LIMIT` or `OFFSET` handed back every group it formed: the rows ARE the
    // count, and the request is answered from them — the executor's proof
    // that a grid it windows in memory is whole.
    const groupCount = groupCountRequestOf(query);
    // [#41875] Asked in the statement's own spelling: on MySQL the window's
    // alias left `assembleStatement` backtick-quoted.
    const countWindow = lowerIdentifierQuotes(GROUP_COUNT_WINDOW_SQL, sqlDialectFor(ctx, objectName));
    if (groupCount && sql.includes(countWindow)) {
      takeGroupCount(rows, groupCount, { limit: query.limit, offset: query.offset });
    } else if (groupCount && !hasWindow(query)) {
      answerWholeGrid(rows, groupCount);
    }
    // [#47765] A page says nothing about the groups it left out, so the answer
    // needs them all: no window, or a count that says the page held every one.
    const whole = Array.isArray(rows) && (!hasWindow(query) || groupCount?.outcome?.groupCount === rows.length);
    answerRelatedReach((ctx as DatasetScopedStrategyContext).relatedReach, (dimension) => (
      whole && reachedColumns.has(dimension) && !unreached.has(dimension)
    ));
    // [#47027] The same proof for a total built from these rows. A duration is
    // no measure of the cube, so it names no aggregate here.
    if (!hasWindow(query)) {
      answerLinesRequest(query, rows, sqlDialectFor(ctx, objectName), (member) => (
        durationOf(member) ? undefined : this.lookupMember(cube, member, 'measure')?.type
      ));
    }

    // Build field metadata
    const fields = this.buildFieldMeta(query, cube);

    return { rows, fields, sql };
  }

  async generateSql(query: AnalyticsQuery, ctx: StrategyContext): Promise<{ sql: string; params: unknown[] }> {
    const { sql, params } = this.compileStatement(query, ctx);
    return { sql, params };
  }

  private compileStatement(
    query: AnalyticsQuery,
    ctx: StrategyContext,
  ): { sql: string; params: unknown[]; reachedColumns: ReadonlyMap<string, string> } {
    const cube = ctx.getCube(query.cube!);
    if (!cube) {
      throw new Error(`Cube not found: ${query.cube}`);
    }

    // [#7598] Unreachable by construction — `canHandle` declined this query.
    // See {@link assertNoCrossFieldComparison} for why it is asserted anyway.
    this.assertNoCrossFieldComparison(query, ctx);

    // [#21249] A base-table column is qualified exactly when THIS statement
    // joins something, and what it joins is known only once every member has
    // been resolved: joins are registered lazily, by whichever member walks a
    // relationship path first, and an absorbed `$or` takes back the joins its
    // branches registered. So the query is compiled once with unqualified base
    // columns, and, when that compile registered any join, once more with
    // every base column qualified. The predicate is the hop resolver's own
    // answer for this query, never `cube.joins`: a cube that declares no join
    // still joins a lookup's declared `reference` (`hop-object.ts`, tier 2),
    // and reading the declaration left `note` bare beside a joined target that
    // also declares `note` — "ambiguous column" on SQLite and PostgreSQL. Both
    // compiles walk the same members through the same resolver, so the second
    // registers the same joins; a statement that joins nothing is compiled
    // once and keeps its columns unqualified (quoted, #33138).
    let clauses = this.compileClauses(query, ctx, cube, null);
    const joinScopes = new Map<string, CompiledReadScope | undefined>();
    if (clauses.joins.size > 0) {
      this.assertJoinsDeclared(query, ctx, clauses.joins);
      for (const [alias, join] of clauses.joins) {
        // The joined OBJECT (for the RLS lookup) is the object the join reads;
        // the ALIAS is how it's referenced in SQL. These differ whenever the
        // relationship is named differently from its target (alias `account` →
        // object `crm_account`). [#20986] Read off the registered join itself —
        // the object `qualifyAndRegisterJoin` joined, never a second resolution.
        joinScopes.set(alias, this.applyReadScope(join.object, alias, ctx));
      }
      const preJoined = this.compilePreJoined(query, ctx, cube, joinScopes);
      if (preJoined) return preJoined;
      clauses = this.compileClauses(query, ctx, cube, joinScopes);
    }
    return this.assembleStatement(query, ctx, cube, clauses, joinScopes);
  }

  /**
   * [#21249] Compile a query's SELECT, GROUP BY and WHERE clauses — the
   * dimensions, the measures with their scoped filters, the `where`, the
   * dataset's own scope and the time-dimension windows — registering the joins
   * its relationship paths walk. `joinScopes` is `null` on the first compile,
   * which finds the joins and writes base-table columns unqualified, and the
   * joined objects' read scopes on the second; see {@link compileStatement}.
   */
  private compileClauses(
    query: AnalyticsQuery,
    ctx: StrategyContext,
    cube: Cube,
    joinScopes: JoinScopes | null,
  ): StatementClauses {
    const params: unknown[] = [];
    const tableName = this.extractObjectName(cube);
    // Map of relation alias → JOIN clause and the object it reads. Populated
    // lazily as dotted dimensions/measures/filters are resolved. [#20986] Each
    // hop's object comes from the one resolver, with the host's answer for a
    // relationship field's declared target — the door's own.
    const joins = new StatementJoins(relationshipReferenceOf(ctx), joinScopes !== null);
    const { dimensionClauses, groupByClauses, reachedColumns } = this.compileDimensions(query, cube, tableName, joins, joinScopes);
    const measures: Array<readonly [string, string]> = [];

    // ── #10298 — the half of a compiled dataset the Cube cannot carry ──────
    // A dataset's definition-level `filter` and each measure's own scoped
    // `filter` live beside the Cube, in the dataset registry. `DatasetExecutor`
    // read them; this strategy did not — so `/api/v1/analytics/query`, which
    // addresses the registered Cube directly, answered UNFILTERED aggregates
    // under the author's measure names while the dashboard answered filtered
    // ones, for the same cube. `undefined` for any cube that is not a compiled
    // dataset, which is why an inferred or manifest cube compiles unchanged.
    const datasetScope = (ctx as DatasetScopedStrategyContext).getDatasetScope?.(query.cube!);

    // [ADR-0053 D-D1, amended — #5930 steps 3 and 4] The column-type reader the
    // `where` door's shared lowering applies at every filter position below —
    // the measure filters, the `where`, the dataset's own scope and the
    // `dateRange` windows (items 7 and 8): a member is `datetime` when the
    // column it binds against is declared so, asked of the SAME target
    // `compileFilterNode` coerces for. It is the ONE source of the whole-day
    // rule on this face: `buildFilterClause` compiles the bound it is handed.
    // A column the host cannot name a type for is read type-blind (item 7):
    // this face is the last seam before its statement runs, so nothing
    // downstream reads the declaration.
    const lowering = declaredDatetimeLowering(
      ctx,
      (member) => this.resolveStorageTarget(cube, member, tableName, joins.referenceOf),
      'type-blind',
      queryDayZone(query, ctx),
    );
    // [#27172] Which `dateRange` member binds a `date` column, asked of the
    // SAME target (`dateRangeWindowBounds`).
    const dateColumn = declaredDateColumn(
      ctx,
      (member) => this.resolveStorageTarget(cube, member, tableName, joins.referenceOf),
    );
    // [#21376, #21426] The comparand verdicts' member reader (both arms read
    // it), asked of the SAME target, and applied at the same three filter
    // positions, before each is normalized ({@link judgedComparands}).
    const comparandTypeOf = memberDeclaredType(ctx, (member) => this.resolveStorageTarget(cube, member, tableName, joins.referenceOf));

    // Build SELECT for measures
    if (query.measures && query.measures.length > 0) {
      for (const measure of query.measures) {
        // The measure's own filter becomes a CONDITIONAL aggregate rather than
        // a `WHERE` conjunct: the statement carries several measures at once and
        // a `WHERE` would narrow ALL of them. Compiled here, inside the SELECT
        // loop, so its bound values are pushed onto `params` in the order the
        // placeholders appear in the statement — the SELECT list precedes the
        // WHERE clause, and `$n` is positional.
        // [#25778, #25906] A measure named `<cube>.<name>` reads the filter its
        // dataset scoped under `<name>`, a duration measure or any other.
        const durationKey = durationMeasureKey(datasetScope?.measureDurations, measure, cube.name);
        const measureFilter = scopedMeasureFilter(datasetScope, measure, cube.name);
        const bound = params.length;
        const predicate = measureFilter
          ? this.compileFilterNode(
              normalizeAnalyticsFilterTree(judgedComparands({ where: measureFilter }, comparandTypeOf), lowering),
              cube,
              tableName,
              joins,
              params,
              ctx,
            )
          : null;
        const duration = durationKey === undefined ? undefined : datasetScope!.measureDurations![durationKey];
        const aggExpr = duration
          ? this.resolveDurationMeasureSql(cube, measure, duration, tableName, joins, predicate, ctx)
          : this.resolveMeasureSql(cube, measure, tableName, joins, predicate, ctx);
        measures.push([measure, bindOncePerPlace(aggExpr, params, bound)]);
      }
    }

    // Bound here because `$n` is positional: the joins stand between the SELECT
    // list and the `WHERE`.
    const joinConditions = this.compileJoinConditions(joinScopes, params, sqlDialectFor(ctx, tableName));

    // Build WHERE clause. The filter is a TREE, so it compiles recursively —
    // a flat loop can only ever AND, which is precisely why an author's `$or`
    // used to be dropped instead of compiled.
    const whereClauses: string[] = [];
    const filterSql = this.compileFilterNode(
      normalizeAnalyticsFilterTree(judgedComparands(query, comparandTypeOf), lowering),
      cube,
      tableName,
      joins,
      params,
      ctx,
    );
    if (filterSql) whereClauses.push(filterSql);

    // [#10298] The dataset's OWN scope, for the door that never went through
    // `DatasetExecutor`. Applied as a plain conjunct because it narrows the
    // whole statement — every measure in it — which is exactly what the
    // definition-level filter means. Redundant on the dataset door (the
    // executor already merged it into `where`) and idempotent there: ANDing a
    // predicate with itself selects the same rows.
    if (datasetScope?.filter) {
      const scopeSql = this.compileFilterNode(
        normalizeAnalyticsFilterTree(judgedComparands({ where: datasetScope.filter }, comparandTypeOf), lowering),
        cube,
        tableName,
        joins,
        params,
        ctx,
      );
      if (scopeSql) whereClauses.push(scopeSql);
    }

    // Build time dimension filters
    if (query.timeDimensions && query.timeDimensions.length > 0) {
      for (const td of query.timeDimensions) {
        // Resolved for every time dimension, window or not, as it always was:
        // it registers the join a relationship-path member walks.
        this.resolveFieldSql(cube, td.dimension, tableName, joins);
        if (td.dateRange) {
          // [#16322] The STRING arm is the CLOSED preset vocabulary (#16041),
          // lowered by the ONE shared resolver `driver-memory` and the ObjectQL
          // strategy also call — so one dashboard's `last_30_days` opens on the
          // same instant on every backend — and REFUSED with the ADR-0112
          // `400 ANALYTICS_DATE_RANGE_UNRECOGNIZED` envelope when it is not a
          // preset name. ⛔ It used to become the point window
          // `col >= 'last_30_days' AND col <= 'last_30_days'` (measured), which
          // is not a narrower query but a nonsense one whose answer depends on
          // how the dialect compares a vocabulary word against a timestamp.
          const resolved = Array.isArray(td.dateRange)
            ? null
            : resolveAnalyticsDateRangeString(td.dateRange, { timezone: query.timezone });
          const [start, end] = resolved
            ? [resolved.start, resolved.end]
            // [commit 86c505286] An oddly-sized array is REFUSED, by the one
            // `explicitDateRangeWindow` every face in this package calls. ⛔ What
            // this replaced was a silent `if (range.length === 2)` DROP: a
            // one-element array emitted no time clause at all, so the query read
            // ALL of history — "plot all of history" is the very failure #16322
            // repaired for the string arm, and it was still live on this arm.
            : explicitDateRangeWindow(td.dateRange as readonly unknown[]);
          // [ADR-0053 D-D1 item 8, amended — #5930 step 4] The window is the
          // `{ $gte, $lte }` pair the ObjectQL strategy hands the engine, lowered
          // by the same reader as this statement's `where`
          // ({@link normalizeDateRangeWindow}) and compiled by the same
          // `compileFilterNode`, so its bounds take the storage-form coercion and
          // the column normalisation every `where` bound takes (#3912). A bare-day
          // explicit end means "through that whole day" (#3777): on a `datetime`
          // column, or one whose type the host cannot name, the lowering rewrites
          // it to `< end+1day`, the same `[gte, lt)` the drill ranges emit, and on
          // the last supported day it drops the end (#20600); on a column declared
          // anything else the end stays inclusive, the comparison the typed
          // drivers run. This face kept its own type-blind copy of that rule
          // until #5930 step 4.
          //
          // [#16322] A RESOLVED window states its own upper reading, and its ends
          // are instants the lowering never widens: every preset stops BEFORE its
          // end instant (`$lt`), the three rolling ones before tomorrow begins, as
          // `today` does. ⛔ An explicit `[a, b]` a CALLER wrote keeps the
          // inclusive reading it has always had — the #16179 separation, on this
          // side too.
          //
          // [#27172] On a `date` column a resolved window is the calendar days
          // it covers in the reference zone, the pair `dateRangeWindowBounds`
          // spells for every face; its instants slid a day early east of UTC.
          const bounds = resolved
            ? dateRangeWindowBounds(resolved, query.timezone, dateColumn(td.dimension))
            : { $gte: start, $lte: end };
          const windowSql = this.compileFilterNode(
            normalizeDateRangeWindow(td.dimension, bounds, lowering),
            cube,
            tableName,
            joins,
            params,
            ctx,
          );
          if (windowSql) whereClauses.push(windowSql);
        }
      }
    }

    return { tableName, reachedColumns, params, dimensionClauses, measures, groupByClauses, whereClauses, joins, joinConditions };
  }

  /** The dimensions' SELECT and GROUP BY items, registering the joins their paths walk. */
  private compileDimensions(
    query: AnalyticsQuery,
    cube: Cube,
    tableName: string,
    joins: StatementJoins,
    joinScopes: JoinScopes | null,
  ): Pick<StatementClauses, 'dimensionClauses' | 'groupByClauses' | 'reachedColumns'> {
    const dimensionClauses: string[] = [];
    const groupByClauses: string[] = [];
    const reachedColumns = new Map<string, string>();
    for (const dim of query.dimensions ?? []) {
      const colExpr = this.resolveDimensionSql(cube, dim, tableName, joins);
      dimensionClauses.push(`${colExpr} AS ${quotedIdentifier(dim)}`);
      groupByClauses.push(colExpr);
      const reached = joinScopes && this.reachedColumn(query, cube, dim, colExpr, tableName, joins, joinScopes);
      if (reached) {
        const name = `__reached_${reachedColumns.size}`;
        reachedColumns.set(dim, name);
        dimensionClauses.push(`${reached} AS ${quotedIdentifier(name)}`);
        groupByClauses.push(reached);
      }
    }
    return { dimensionClauses, groupByClauses, reachedColumns };
  }

  /**
   * [#46536] The read scope of a joined object belongs to its join, so a base
   * row whose related record the reader may not read stays, with nothing
   * joined to it: every column of the alias is NULL there, exactly as for a
   * row with no related record. In the `WHERE` the scope dropped that row
   * from every measure of the statement, and a count depended on which
   * measure stood beside it. A chained join compares its key with a column of
   * the alias before it, so nothing is reached past a record the reader may
   * not read.
   */
  private compileJoinConditions(
    joinScopes: JoinScopes | null,
    params: unknown[],
    dialect: AnalyticsSqlDialect,
  ): Map<string, string> {
    const joinConditions = new Map<string, string>();
    for (const [alias, scope] of joinScopes ?? []) {
      if (!scope?.sql) continue;
      const condition = numberPlaceholders(scope, params);
      // The scope of a joined object is evaluated per joined row; the key beside
      // it finds the record.
      const perRow = dialect === 'mysql';
      joinConditions.set(alias, perRow ? `CASE WHEN ${condition} THEN 1 ELSE 0 END = 1` : condition);
    }
    return joinConditions;
  }

  /**
   * [#46907] The statement that adds up by the object's own columns and joins
   * the related records afterwards, or `undefined` for a query that keeps its
   * one SELECT (`pre-join-aggregation.ts` says which, and why the answers are
   * equal). The values are bound in the order the text places them: the
   * measures and the `WHERE` inside, then the joins.
   */
  private compilePreJoined(
    query: AnalyticsQuery,
    ctx: StrategyContext,
    cube: Cube,
    joinScopes: JoinScopes,
  ): { sql: string; params: unknown[]; reachedColumns: ReadonlyMap<string, string> } | undefined {
    const table = this.extractObjectName(cube);
    const dialect = sqlDialectFor(ctx, table);
    const paths = (query.dimensions ?? []).map((dim) => this.lookupMember(cube, dim, 'dimension')?.sql ?? dim);
    const columns = groupedBeforeJoin(dialect, hasWindow(query), paths);
    if (!columns) return undefined;
    // A measure or a filter that walks a relationship needs its join first.
    const own = this.compileClauses({ ...query, dimensions: [] }, ctx, cube, null);
    if (own.joins.size > 0 || own.joins.readsExpression) return undefined;

    const { params, measures } = own;
    const baseScope = this.applyReadScope(table, table, ctx);
    const where = baseScope?.sql ? [...own.whereClauses, `(${numberPlaceholders(baseScope, params)})`] : own.whereClauses;
    const joins = new StatementJoins(relationshipReferenceOf(ctx), true);
    const { dimensionClauses, reachedColumns } = this.compileDimensions(query, cube, table, joins, joinScopes);
    const sql = preJoinStatementSql({
      table,
      columns,
      measures,
      where,
      dimensions: dimensionClauses,
      joins: joinsSql(joins, joinScopes, this.compileJoinConditions(joinScopes, params, dialect)),
      order: orderClauseSql(orderByReached(query.order, reachedColumns), dialect),
    });
    return { sql, params, reachedColumns };
  }

  /** ADR-0021 D-C: refuse a join no relationship of the dataset declares. */
  private assertJoinsDeclared(query: AnalyticsQuery, ctx: StrategyContext, joins: StatementJoins): void {
    // Reject any join not backed by a relationship the dataset declared.
    const allowed = ctx.getAllowedRelationships?.(query.cube!);
    if (allowed) {
      for (const alias of joins.keys()) {
        if (!allowed.has(alias)) {
          // [#5367] `DATASET_INVALID` / 400 — verified caller-shaped before
          // enveloping. Every join in `joins` was registered by
          // `qualifyAndRegisterJoin`, and on the dataset route the only inputs
          // that can register one OUTSIDE the allowlist are the REQUEST's own:
          // `lookupMember`'s synthetic relation fallback mints a dotted
          // dimension nobody declared, so `selection.dimensions`,
          // `selection.timeDimensions` and a `runtimeFilter` member spelled
          // `account.name` would each land here. [#28258, #28556, #28557]
          // `AnalyticsService.assertDimensionJoinsBacked` now refuses all three
          // in the call context, `INVALID_FIELD` / 400, before any strategy
          // runs, so on the dataset route nothing a request names reaches this
          // check; it stays for the hook below. The dataset's OWN dimensions and
          // measures cannot: `compileDataset`'s `assertDeclared` refuses an
          // undeclared relationship path at compile time (also 400
          // `DATASET_INVALID`, so the two agree rather than diverge), and
          // `resolveMeasureSql` has no synthetic fallback at all.
          //
          // The one non-caller trigger is the legacy
          // `config.getAllowedRelationships` hook for hand-authored cubes,
          // where a mismatch is the host's configuration rather than the
          // caller's query. It is unreachable from
          // `/analytics/dataset/query`: `queryDataset` registers the compiled
          // dataset first, so `getAllowedRelationships` answers from
          // `datasetRegistry` and never falls through to the hook.
          throw datasetInvalidError(
            `[NativeSQLStrategy] join "${alias}" is not backed by a declared relationship on ` +
            `cube "${query.cube}". v1 only joins along relationships listed in the dataset's \`include\`.`,
          );
        }
      }
    }
  }

  /**
   * [#21249] Inject the base object's read scope and assemble the statement
   * from the clauses {@link compileClauses} produced. The joins carry the
   * joined objects' scopes already ([#46536]).
   */
  private assembleStatement(
    query: AnalyticsQuery,
    ctx: StrategyContext,
    cube: Cube,
    clauses: StatementClauses,
    joinScopes: JoinScopes,
  ): { sql: string; params: unknown[]; reachedColumns: ReadonlyMap<string, string> } {
    const { tableName, reachedColumns, params, groupByClauses, whereClauses, joins, joinConditions } = clauses;
    const selectClauses = [...clauses.dimensionClauses, ...clauses.measures.map(([name, aggregate]) => `${aggregate} AS ${quotedIdentifier(name)}`)];

    // The tenant/RLS read scope of the base table is the predicate the raw-SQL
    // path would otherwise skip. It decides which rows are counted at all, so
    // it stays in the `WHERE`.
    const baseScope = this.applyReadScope(this.extractObjectName(cube), tableName, ctx);
    if (baseScope?.sql) whereClauses.push(`(${numberPlaceholders(baseScope, params)})`);
    const scopes = [baseScope, ...joinScopes.values()].map((scope) => scope?.filter);

    // [#21365] The dialect of the driver `execute()` hands this statement to —
    // the base object's, the one `executeRawSql` is called with. [#25907] The
    // order states its NULL placement in it. [#31626] SQL Server's lone limit
    // is a `TOP (n)` after `SELECT` (`windowTopSql`).
    const dialect = sqlDialectFor(ctx, this.extractObjectName(cube));
    // [query_dataset totalGroups] A caller that asked for the group count
    // (`dataset-group-count.ts`) gets it from THIS statement: a window over
    // its groups runs after the `GROUP BY` and ahead of the `ORDER BY` and the
    // window, so every row answers how many groups formed before the cut. Only
    // on a dialect it parses on, and never under a member's own name.
    const projected = countedGroupsSql(query, dialect, selectClauses);
    // [ADR-0170 D3] A read scope holding a fixed-read leaf states MySQL's plan
    // hint, on this top SELECT: the one place MySQL takes it.
    let sql = `SELECT ${fixedReadLeafPlanHintSql(dialect, scopes)}${windowTopSql(query.limit, query.offset, dialect)}${projected.join(', ')} FROM ${quotedIdentifier(tableName)}`;
    if (joins.size > 0) sql += ` ${joinsSql(joins, joinScopes, joinConditions)}`;
    if (whereClauses.length > 0) {
      sql += ` WHERE ${whereClauses.join(' AND ')}`;
    }
    if (groupByClauses.length > 0) {
      sql += ` GROUP BY ${groupByClauses.join(', ')}`;
    }
    const orderSql = orderClauseSql(orderByReached(query.order, reachedColumns), dialect);
    sql += orderSql;
    sql += windowClauseSql(query.limit, query.offset, dialect, orderSql !== '');

    // [#41875] Every clause above spells its identifiers ANSI (`"name"`), which
    // MySQL's stock `sql_mode` reads as a string literal. The whole statement
    // is rendered in the dialect's identifier quote HERE, once, so the
    // statement `execute` runs and the `/analytics/sql` echo stay one string
    // (`sql-identifier-quote.ts`); every other dialect keeps its bytes.
    const refusalLog = {
      logger: (ctx as DatasetScopedStrategyContext).fixedReadLeafRefusal?.logger,
      subject: `the statement for object "${this.extractObjectName(cube)}" (cube "${query.cube}")`,
    };
    return { sql: lowerIdentifierQuotes(sql, dialect, refusalLog), params, reachedColumns };
  }

  // ── Helpers ──────────────────────────────────────────────────────

  /**
   * ADR-0021 D-C — compile an object's read scope (tenant + RLS predicate), for
   * the `WHERE` (the base object) or the `ON` of its join. The scope is a
   * canonical `FilterCondition` (what the RLSCompiler emits);
   * `compileScopedFilterToSql` turns it into alias-qualified, parameterized SQL (fail-closed — it throws rather than drop a predicate).
   * The caller renumbers the `?` placeholders into the strategy's `$N` scheme
   * where the clause stands ({@link numberPlaceholders}).
   * `undefined` when the runtime provides no scope hook (the caller is then
   * responsible for isolation — see contract note), or when the object has none.
   *
   * The scope itself rides along for the plan hint on the statement's `SELECT`
   * (`fixedReadLeafPlanHintSql`).
   */
  private applyReadScope(
    objectName: string,
    alias: string,
    ctx: StrategyContext,
  ): CompiledReadScope | undefined {
    if (typeof ctx.getReadScope !== 'function') return undefined;
    const filter = ctx.getReadScope(objectName);
    if (filter === undefined || filter === null) return undefined;
    // [#14079] The declared-type rule rides along, so a policy's text operator
    // over a numeric or boolean column compiles to the contract's constant
    // rather than a `LIKE` Postgres refuses at query time (a 500 on a scope the
    // platform accepted). `undefined` when the host wired no field metadata.
    // [#15684] …and so does the dialect, so a policy's case-SENSITIVE
    // `$contains` compiles to a construct that IS case-exact on the engine that
    // will run it. A read scope admitting rows the predicate excludes is
    // over-reach (#3948), not a loose filter — and this is the merge site where
    // that scope becomes an executed statement.
    // [#20075] …and so does the request context, so a scope placeholder
    // (`{current_user_id}`, `{today}`) binds the value the ObjectQL face's
    // engine resolves for this caller, on this hop, rather than its literal
    // text; one it cannot resolve is refused in the read-scope envelope.
    // [#20445] …and so does the declared value shape, so a policy's `$empty`
    // is answered by the field's row of the ruled per-type table.
    // [#36190] …and so does the storing driver's JSON-column class, so a
    // scalar comparison on a single-value media column it still keeps as
    // JSON is refused here as it is at the `where` door.
    // [#21505] …and so does the driver's temporal coercion pair (ADR-0053
    // D-A1 / D-A2), bound to the OBJECT (never the alias), so a temporal
    // comparand binds in the column's storage form and the scope admits the
    // rows the engine admits.
    // [ADR-0155 D2, D4] …and the object and this service's refusal sink, so a
    // share-grant leaf compiles to its subquery in the scope of the object it
    // names, and a leaf out of position is refused in D4's envelope, logged
    // once. `canHandle` declined D4's two classes before this point.
    const { sql, params: scopeParams } = compileScopedFilterToSql(filter, alias, {
      object: objectName,
      fixedReadLeafRefusal: (ctx as DatasetScopedStrategyContext).fixedReadLeafRefusal,
      nonTextColumn: nonTextColumnResolver(ctx, objectName),
      dialect: sqlDialectFor(ctx, objectName),
      context: ctx.context,
      declaredValueShape: declaredValueShapeResolver(ctx, objectName),
      jsonColumnFieldClass: readScopeJsonColumnClassResolver(ctx, objectName),
      coerceTemporalFilterValue: ctx.coerceTemporalFilterValue
        ? (field, value) => ctx.coerceTemporalFilterValue!(objectName, field, value)
        : undefined,
      coerceTemporalFilterColumn: ctx.coerceTemporalFilterColumn
        ? (field, columnSql) => ctx.coerceTemporalFilterColumn!(objectName, field, columnSql)
        : undefined,
    });
    // [#13926] The #13640 door guard, at THIS strategy's merge site. This is
    // not an echo: `execute()` runs this method's output through
    // `ctx.executeRawSql`, so a scope the compiler lowers to a boolean
    // constant (`$not` over `$in: []` and its measured siblings — the #13571
    // verdict's declared residue) used to become a real whole-table read for
    // any producer the `getReadScope` spec contract admits (measured
    // end-to-end in `read-scope-vacancy-three-faces.test.ts`; in-repo the
    // RLS compiler's #13570 producer guard was the only protection). Runs
    // per OBJECT — the base table and every joined hop — and AFTER the
    // compiler on purpose: shapes the compiler already refuses keep their
    // #13571 messages (door-distinguishable logs), and the guard closes
    // exactly the shapes that compile-but-vacate.
    assertReadScopeCannotVacate(filter, objectName);
    // [#19995, ruling C] …and the engine's own admission, as at every other
    // engine-bound merge: the scope ALONE, asked of the host's judge with the
    // context this statement's placeholders resolved against, refused in the
    // withheld `READ_SCOPE_COMPILE_FAILED` / 500 before the statement runs.
    // Last, so a scope the guards above refuse keeps their sentence. A host
    // that cannot answer is not judged, and keeps the guards above.
    assertReadScopeAdmittedByEngine(filter, objectName, ctx.context, ctx as DatasetScopedStrategyContext);
    return { filter, sql, params: scopeParams };
  }

  /**
   * [#46536] The SELECT and GROUP BY expression that keeps a group whose
   * related record was not reached apart from one whose value is empty, or
   * `undefined` for a dimension that reads no scoped join. The engine path
   * answers {@link RESTRICTED_BUCKET} for the first and the empty value for the
   * second, and `execute()` does the same by this column. A row with no related
   * record is answered as one the reader may not read, on both paths.
   */
  private reachedColumn(
    query: AnalyticsQuery,
    cube: Cube,
    dimension: string,
    column: string,
    parentTable: string,
    joins: StatementJoins,
    joinScopes: JoinScopes,
  ): string | undefined {
    const path = this.lookupMember(cube, dimension, 'dimension')?.sql ?? dimension;
    if (!path.includes('.') || !IDENTIFIER_PATH.test(path)) return undefined;
    const hops = resolvePathHops(cube, parentTable, path.split('.').slice(0, -1), joins.referenceOf);
    if (!hops.some((hop) => joinScopes.get(hop.alias)?.sql)) return undefined;
    const notReached = query.order?.[dimension] === 'asc' ? REACHED.notReachedFirst : REACHED.notReachedLast;
    return `CASE WHEN ${quotedIdentifier(hops[hops.length - 1].alias)}."id" IS NULL THEN ${notReached} ` +
      `WHEN ${column} IS NULL THEN ${REACHED.empty} ELSE ${REACHED.value} END`;
  }

  /**
   * Resolve a dimension/measure/filter SQL expression that may reference a
   * related table via dot notation (e.g. `account.industry`).
   *
   * A dotted `sql` is a relationship PATH (ADR-0071 multi-hop): every segment
   * but the last is a to-one relationship hop, the last is the column. Each hop
   * synthesises a `LEFT JOIN` aliased by its full path prefix, chained
   * parent→child. The convention (matching the auto-cube generator and
   * ObjectStack object schemas) for a single hop is:
   *
   *   <parentTable>.<lookupField> = <lookupField>.id
   *
   * and the joined TABLE at each hop is the object {@link resolvePathHops}
   * names for it ([#20986]): the cube's declared join, else the lookup
   * field's declared target, else the alias itself. A lookup named after its
   * target joins `LEFT JOIN "account" ON …`; one named differently joins its
   * target under the field's alias, `LEFT JOIN "crm_person" "owner" ON …`.
   *
   * Returns the qualified SQL reference (e.g. `"account"."industry"`).
   * A base-table column (no dot) is returned qualified with the base table
   * when the statement joins something, and as-is otherwise.
   */
  private qualifyAndRegisterJoin(
    rawSql: string,
    parentTable: string,
    joins: StatementJoins,
    cube?: Cube,
  ): string {
    if (!rawSql.includes('.')) {
      // Base-table column. When the statement joins another table, a bare
      // column that also exists on a joined table (e.g. base `status` vs joined
      // `account.status`) makes the SQL engine raise "ambiguous column name".
      // Qualify plain identifiers with the base table; leave SQL expressions
      // and `*` untouched. A statement that joins nothing writes the column
      // unqualified, `"<column>"`.
      //
      // [#21249] "Joins something" is THIS statement's joins, as the hop
      // resolver registered them — `joins.qualifyBaseColumns`, set by
      // `generateSql` — never whether the cube declares a join. The declaration
      // answers for the cube, not the statement: a cube declaring no join still
      // joins a lookup's declared `reference`, and its base columns were left
      // bare beside it.
      //
      // [#33138] A plain identifier is a column and is always QUOTED, joined
      // or not. Left bare, a field whose name is a SQL keyword reached the
      // statement as that keyword: a relationship field named `order`,
      // `group` or `select` answered `500 DATABASE_ERROR` (`near "order":
      // syntax error`), and on Postgres a bare `user` is `CURRENT_USER`, so a
      // field named `user` would group every row under the database role.
      // Quoting is what the joined form above already does, so a bare name
      // means the same column in both statements.
      if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(rawSql)) {
        return joins.qualifyBaseColumns
          ? `${quotedIdentifier(parentTable)}.${quotedIdentifier(rawSql)}`
          : quotedIdentifier(rawSql);
      }
      joins.readsExpression = true;
      return rawSql;
    }
    // A dot does not by itself mean "relationship path". `SUM(account.amount)`
    // is one SQL EXPRESSION that happens to contain a dot, and splitting it as a
    // path produced `"SUM(account"."amount)"` plus a phantom
    // `LEFT JOIN "SUM(account"` — invalid SQL and a join to a table that does not
    // exist. Only qualify when every segment is a bare identifier; otherwise the
    // author wrote an expression and it is returned as-is. #4157.
    if (!IDENTIFIER_PATH.test(rawSql)) {
      joins.readsExpression = true;
      return rawSql;
    }
    // Multi-hop (ADR-0071): the dotted path IS the join chain. Every segment but
    // the last is a relationship hop; the last is the column. The join ALIAS at
    // each hop is the full path PREFIX (`account`, then `account.owner`), which
    // encodes its own parent (the prefix minus its last segment) and FK column
    // (that segment). Register one LEFT JOIN per prefix, chaining parent→child.
    const segments = rawSql.split('.');
    const column = segments[segments.length - 1];
    const hops = segments.slice(0, -1);
    if (hops.length === 0 || !column) return rawSql;
    let parentAlias = parentTable;
    // [#20986] The joined TABLE at each hop is the object the one resolver
    // names — the cube's join keyed by the same alias (emitted by the dataset
    // compiler), else the relationship field's declared target, else the alias
    // for a host that cannot answer — and the join records it, so the read
    // scope `generateSql` applies to the alias is that object's.
    for (const hop of resolvePathHops(cube, parentTable, hops, joins.referenceOf)) {
      const alias = hop.alias;
      if (!joins.has(alias)) {
        // Only emit an explicit alias when the table differs from it; when they
        // match, `LEFT JOIN "account" ON …` is cleaner (and back-compat).
        const tableRef =
          hop.object === alias ? quotedIdentifier(alias) : `${quotedIdentifier(hop.object)} ${quotedIdentifier(alias)}`;
        joins.set(alias, {
          sql:
            `LEFT JOIN ${tableRef} ON ${quotedIdentifier(parentAlias)}.${quotedIdentifier(hop.field)} = ` +
            `${quotedIdentifier(alias)}."id"`,
          object: hop.object,
        });
      }
      parentAlias = alias;
    }
    return `${quotedIdentifier(parentAlias)}.${quotedIdentifier(column)}`;
  }

  /**
   * Resolve a member reference (dimension, measure, or filter field) to its
   * cube definition.
   *
   * The declared key a spelling names is {@link declaredCubeMemberKey}'s one
   * rule, which the door's gates read too: the key verbatim (an exact dotted
   * key included), behind the cube's own qualifier (`<cube>.<field>`,
   * `<object>.<field>`), or through an underscore-flattened key
   * (`account_industry`) whose `sql` is that same relationship path. [#31842]
   * A dotted spelling never names a key by its tail alone: `vendor.region` is
   * not the base `region`.
   *
   * A dotted dimension that names no declared key is a relation traversal
   * (`account.industry`): it comes back as a synthetic definition whose `sql`
   * is the dotted reference, so the JOIN machinery picks it up.
   */
  private lookupMember(
    cube: Cube,
    member: string,
    kind: 'dimension' | 'measure',
  ): { sql: string; type?: string } | undefined {
    const bag = kind === 'dimension' ? cube.dimensions : cube.measures;
    const key = declaredCubeMemberKey(cube, bag, member);
    if (key !== undefined) return bag[key];
    // Synthetic relation traversal — let qualifyAndRegisterJoin handle it.
    if (kind === 'dimension' && member.includes('.')) return { sql: member, type: 'string' };
    return undefined;
  }

  private resolveDimensionSql(
    cube: Cube,
    member: string,
    parentTable: string,
    joins: StatementJoins,
  ): string {
    // `lookupMember` answers every dotted member (a declared key, or the
    // synthetic traversal), so an undeclared one here is a bare base column.
    const dim = this.lookupMember(cube, member, 'dimension');
    return this.qualifyAndRegisterJoin(dim ? dim.sql : member, parentTable, joins, cube);
  }

  /**
   * @param predicate - The measure's own scoped filter, already compiled to a
   *   SQL boolean (`null` = the measure declares none, or declares one that
   *   constrains nothing — `compileFilterNode`'s TRUE). #10298.
   * @param ctx - [#21042] The host's answers this compile reads for the
   *   aggregand: the column's declared shape (`declaredValueShape`) and the
   *   dialect the statement runs on (`sqlDialect`).
   */
  private resolveMeasureSql(
    cube: Cube,
    member: string,
    parentTable: string,
    joins: StatementJoins,
    predicate: string | null,
    ctx: StrategyContext,
  ): string {
    const measure = this.lookupMember(cube, member, 'measure') as
      | { sql: string; type: string }
      | undefined;
    // `lookupMember`'s synthetic relation fallback is dimension-only, so an
    // undeclared measure name lands here — a typo, or a query naming a metric
    // this cube does not have. It used to return `COUNT(*)`: the caller asked
    // for revenue and got a row count, aliased AS "revenue". #4157.
    if (!measure) {
      const declared = Object.keys(cube.measures ?? {});
      // [#5716] `INVALID_FIELD` / 400, naming the member — the request's
      // `measures` entry is the only input, and #4437's gate already answers
      // exactly this code for the measure one character away (a measure whose
      // SOURCE FIELD the object lacks). Two spellings of "your `measures` entry
      // is wrong" must not get two wire shapes. `DATASET_INVALID` would be wrong
      // on the other face this fires on: `/analytics/query` names a cube, not a
      // dataset.
      throw invalidMemberError(
        `[native-sql-strategy] cube "${cube.name}" declares no measure "${member}"` +
          (declared.length ? ` (declared: ${declared.join(', ')})` : ' (it declares none)'),
        { member, param: 'measures', cube: cube.name },
      );
    }

    // [#21000] The aggregate the measure names — or the one refusal both
    // strategies give a type no aggregate lowers ({@link aggregateOfMeasure}):
    // a retired custom-SQL-expression type (`number` / `string` / `boolean`),
    // whose column this path used to emit unaggregated, or a type the spec
    // never declared. Asked before anything is lowered, so nothing else the
    // statement carries can route around it.
    const aggregate = aggregateOfMeasure(cube.name, member, measure.type);

    const column = measure.sql === '*'
      ? '*'
      : this.qualifyAndRegisterJoin(measure.sql, parentTable, joins, cube);

    // [#21042, #47904] The call is the engine's own (`aggregateCallSql`,
    // `@objectstack/core`, which `driver-sql`'s `aggregate()` writes too): `sum`
    // and `avg` answer the exact result, and on PostgreSQL a boolean aggregand
    // is cast to `int` for `sum` / `avg` / `min` / `max` (#11635), never for the
    // counts. The column's
    // class is the one predicate's, over the declaration the host relays for
    // the object the column lives on — the base object, or the object a
    // relationship path's last hop reads ({@link measureColumnOf}, through the
    // one hop resolver). An expression, a column the host cannot describe, or a host
    // that names no dialect gets no class or no policy, and is aggregated as
    // stored.
    const target = measureColumnOf(cube, parentTable, measure.sql, joins.referenceOf);
    const aggregateSql = (call: (func: string, value: string) => string): string =>
      column === '*' || !Object.prototype.hasOwnProperty.call(AGGREGATE_ANSWER_KIND, aggregate)
        ? call(aggregate, column)
        : aggregateCallSql(
            aggregate as keyof typeof AGGREGATE_ANSWER_KIND,
            target
              ? aggregandColumnClass(declaredValueShapeResolver(ctx, target.object)?.(target.field))
              : undefined,
            aggregandDialectOf(sqlDialectFor(ctx, parentTable)),
            column,
            call,
          );

    if (predicate !== null) {
      if (CONDITIONAL_AGGREGATE_SQL[aggregate]) {
        return withEmptyGroupIdentity(aggregate, aggregateSql((func, value) => CONDITIONAL_AGGREGATE_SQL[func](value, predicate)));
      }
      // [#10298] Deliberately BARE — an undeclared 500, the tier
      // {@link aggregateOfMeasure} answers in. The conditional table is keyed
      // identically to {@link AGGREGATE_SQL} (`aggregation-lockstep.test.ts`),
      // and the aggregate above was admitted from that table, so what would
      // reach here is our own drift between the two. Emitting the unfiltered
      // aggregate instead is precisely the defect this card closes: a 200
      // carrying different arithmetic than the author declared.
      throw new Error(
        `[native-sql-strategy] measure "${member}" on cube "${cube.name}" carries a ` +
          `scoped filter, but its type "${aggregate}" has no conditional form ` +
          `(conditional: ${CONDITIONAL_AGGREGATE_SQL_KEYS.join(', ')}).`,
      );
    }

    // [#5716 → #21000] Never `COUNT(*)` for a type this table does not key —
    // {@link aggregateOfMeasure} admitted `aggregate` FROM this table, and
    // refused (bare, undeclared 500, the spec's own words) every type it does
    // not key, before anything was lowered.
    return withEmptyGroupIdentity(aggregate, aggregateSql((func, value) => AGGREGATE_SQL[func](value)));
  }

  /**
   * [#25778] A dataset duration measure: `aggregate` over the per-row time
   * from `duration.from` to `duration.to`, two `datetime` columns of the base
   * object, in `duration.unit` (`duration-measure-sql.ts`). Each column reads
   * through the host's temporal repair, as a filter on it does, so a legacy
   * SQLite column that still holds epoch integers measures the same instants.
   * Under a measure filter the operand takes the conditional aggregate, as
   * every other measure's does, and over nothing it answers its aggregate's
   * declared identity in the statement ({@link withEmptyGroupIdentity}), so a
   * `sum` with no record carrying both columns sorts and pages as its `0`.
   */
  private resolveDurationMeasureSql(
    cube: Cube,
    member: string,
    duration: DurationMeasureSpec,
    parentTable: string,
    joins: StatementJoins,
    predicate: string | null,
    ctx: StrategyContext,
  ): string {
    const dialect = sqlDialectFor(ctx, parentTable);
    // Unreachable by construction: {@link canHandle} declines a duration
    // measure on `'unknown'`. Deliberately BARE, an undeclared 500, the tier
    // of {@link assertNoCrossFieldComparison}: arriving here is drift between
    // our own routing gate and this emitter, never the author's mistake.
    if (!hasDurationSql(dialect)) {
      throw new Error(
        `[native-sql-strategy] duration measure "${member}" on cube "${cube.name}" reached the SQL ` +
          `compiler on a datasource whose dialect the host does not name; \`canHandle\` declines it there.`,
      );
    }
    const column = (field: string) => this.temporalColumn(
      ctx,
      { object: parentTable, field },
      this.qualifyAndRegisterJoin(field, parentTable, joins, cube),
    );
    const operand = durationOperandSql(dialect, column(duration.from), column(duration.to), duration.unit);
    return withEmptyGroupIdentity(
      duration.aggregate,
      predicate !== null
        ? CONDITIONAL_AGGREGATE_SQL[duration.aggregate](operand, predicate)
        : AGGREGATE_SQL[duration.aggregate](operand),
    );
  }

  /**
   * [#31880] The definition a FILTER member resolves to: the declared member
   * it names across both bags ({@link declaredCubeFilterMember}: dimensions,
   * then measures, the where gate's order), else — for a dotted one — the
   * synthetic relation traversal. The declared measure comes first, so
   * `CUBE.total` reads the measure's column exactly as `total` does instead of
   * joining a hop named for the cube.
   */
  private lookupFilterMember(cube: Cube, member: string): { sql: string; type?: string } | undefined {
    const declared = declaredCubeFilterMember(cube, member);
    if (declared) return declared.kind === 'dimension' ? cube.dimensions[declared.key] : cube.measures[declared.key];
    return this.lookupMember(cube, member, 'dimension');
  }

  private resolveFieldSql(
    cube: Cube,
    member: string,
    parentTable: string,
    joins: StatementJoins,
  ): string {
    const entry = this.lookupFilterMember(cube, member);
    if (entry) return this.qualifyAndRegisterJoin(entry.sql, parentTable, joins, cube);
    // [#21249] A member the cube does not declare is a base-table column too
    // (`where: { id }`), so it takes the same qualification as a declared one:
    // returned bare it sat beside a joined target's own `id`, ambiguous.
    // [#31842] Only a bare one reaches here: `lookupMember` answers every
    // dotted member, so no second segment is ever read as a base column.
    return this.qualifyAndRegisterJoin(member, parentTable, joins, cube);
  }

  /**
   * The key column of the row a filter member's relationship path reaches, as
   * {@link qualifyAndRegisterJoin} joined it (`"order"."id"`, or
   * `"account__owner"."id"` for two hops), or `null` for a base-table column or
   * an SQL expression. The hops are {@link resolvePathHops}'s, the one resolver
   * the join itself reads; every hop joins `ON … = "<alias>"."id"`, so the last
   * hop's key is NULL exactly when the chain reached no row. Read after the
   * leaf resolved, so the join is registered.
   */
  private joinedParentKey(
    cube: Cube,
    member: string,
    parentTable: string,
    joins: StatementJoins,
  ): string | null {
    const rawSql = this.lookupFilterMember(cube, member)?.sql ?? member;
    if (!rawSql.includes('.') || !IDENTIFIER_PATH.test(rawSql)) return null;
    const hops = rawSql.split('.').slice(0, -1);
    const resolved = resolvePathHops(cube, parentTable, hops, joins.referenceOf);
    const last = resolved[resolved.length - 1];
    return last && joins.has(last.alias) ? `${quotedIdentifier(last.alias)}."id"` : null;
  }

  /**
   * Resolve the (object, column) a filter member binds against, so its
   * comparand can be coerced to that column's on-disk storage form.
   *
   * Mirrors `resolveFieldSql`'s `sql` resolution but yields the *logical*
   * target rather than the qualified SQL:
   *   - A dotted column (`account.region`, emitted for a relation traversal)
   *     belongs to the JOINED object — the object the path's last hop reads,
   *     as {@link resolvePathHops} names it for the join itself ([#20986]: the
   *     cube's join, else the lookup field's declared target, else the alias)
   *     — and the tail is the column.
   *   - Otherwise the column lives on the cube's BASE table. Use the dimension's
   *     resolved `sql` (the real column, which may differ from the member name,
   *     e.g. dimension `assessed` → column `assessed_at`) rather than the member.
   */
  private resolveStorageTarget(
    cube: Cube,
    member: string,
    baseTable: string,
    referenceOf: HopReference | undefined,
  ): { object: string; field: string } {
    const rawSql = this.lookupFilterMember(cube, member)?.sql ?? member;

    if (rawSql.includes('.')) {
      // Multi-hop (ADR-0071): the column's owning object is the object the
      // relationship PATH (all segments but the last) reaches; the column is
      // the last.
      const segments = rawSql.split('.');
      const field = segments[segments.length - 1];
      const object = columnObjectOf(cube, baseTable, rawSql, referenceOf);
      return { object, field };
    }
    return { object: baseTable, field: rawSql };
  }

  /**
   * Apply the storage-form coercion for a single comparand. Prefers the
   * driver-backed `coerceTemporalFilterValue` hook (single source of truth for
   * the date/datetime storage convention — see StrategyContext); when the hook
   * is absent, or returns the value unchanged (the field is not a temporal
   * column, or the dialect stores it as a native timestamp), falls back to
   * {@link toSqlBindValue} so an unbindable JS type still reaches the driver as
   * something it can bind.
   *
   * [#5526] `value` is `unknown`, not `string`, because a leaf now carries the
   * author's comparand at its own type. Both halves of this method were already
   * `unknown`-typed for it: the hook's contract is
   * `coerceTemporalFilterValue(object, field, value: unknown)` and the fallback
   * converts only what a driver cannot bind. What CHANGED is that a string is no
   * longer re-typed on the way out — the fallback used to be
   * `coerceFilterValueForSql`, which read `'007'` as the integer `7`.
   */
  private coerceTemporal(
    ctx: StrategyContext,
    target: { object: string; field: string },
    value: unknown,
  ): unknown {
    if (typeof ctx.coerceTemporalFilterValue === 'function') {
      const coerced = ctx.coerceTemporalFilterValue(target.object, target.field, value);
      // Hook returns the value untouched for non-temporal / native-timestamp
      // columns; only short-circuit when it actually changed the value.
      if (coerced !== value) return coerced;
    }
    return toSqlBindValue(value);
  }

  /**
   * The column side of {@link coerceTemporal}: normalise the reference so it
   * reads in the storage form the comparand was coerced into.
   *
   * ⛔ What that form is, on which dialect, is stated in ONE place —
   * `AnalyticsServiceConfig.coerceTemporalFilterValue`'s storage-reality block
   * in `analytics-service.ts` (#16737) — and this docblock deliberately does not
   * restate it. It used to, in a form that has been wrong since #3912: "a SQLite
   * `Field.datetime` column carries an INTEGER epoch and ISO TEXT at the SAME
   * time" describes a database written before the canonical convention and not
   * yet backfilled, not the steady state.
   *
   * What is true of THIS method either way: the mixed column is the case it
   * exists for (#3912 — a `dateRange: last_30_days` on `created_date` read 0
   * with 29 rows in range, because coercing the value alone fixes one half and
   * empties the other), and every column the driver reports as converged — plus
   * every dialect with a real temporal type — gets its reference back verbatim,
   * so the comparison stays indexable.
   */
  private temporalColumn(
    ctx: StrategyContext,
    target: { object: string; field: string },
    col: string,
  ): string {
    if (typeof ctx.coerceTemporalFilterColumn !== 'function') return col;
    return ctx.coerceTemporalFilterColumn(target.object, target.field, col) || col;
  }

  /**
   * Compile a normalized filter node into a boolean SQL expression, recursing
   * through the combinators. `null` = no constraint.
   *
   * Leaves go through {@link buildFilterClause} exactly as they did when this
   * was a flat loop, so the storage-form coercion applies at every depth —
   * including inside an `$or`, where a second, combinator-aware implementation
   * would have been free to drift from the first. The calendar-day upper-bound
   * rule (#3777) is not applied here at any depth: the tree arrives with it
   * already applied by the shared lowering (#5930 step 4).
   *
   * Parenthesisation is explicit rather than left to SQL's precedence: `AND`
   * does bind tighter than `OR`, so `a AND b OR c` happens to be right, but
   * being right by construction is what keeps a future edit from making it
   * wrong.
   *
   * # `null` is the constant TRUE, and TRUE absorbs a disjunction (#5325)
   *
   * A `null` return means "constrains nothing", which is the boolean TRUE — the
   * AND identity, so it drops out of an `and`, but the OR ABSORBER, so one TRUE
   * disjunct makes the whole `or` TRUE. Filtering it out of an `or` narrowed the
   * query to the surviving branches. `NOT TRUE ≡ FALSE`, so a negation whose
   * operand constrains nothing compiles to the FALSE constant rather than
   * disappearing (which added no `WHERE` and charted every row).
   *
   * # The invariant that keeps `params` aligned
   *
   * **A call that returns `null` leaves `params` exactly as it found it.** It
   * has to: a value bound with no `$n` to consume it shifts every later
   * placeholder onto the wrong value, and a filter that binds the WRONG comparand
   * is worse than one that is merely too wide (#5297). Leaves decide emptiness
   * before they bind, and the absorbing `or` — the one place a clause that HAS
   * bound is discarded — truncates back to the length it started at, so the
   * invariant holds inductively for every node kind.
   */
  private compileFilterNode(
    node: NormalizedFilterNode | null,
    cube: Cube,
    parentTable: string,
    joins: StatementJoins,
    params: unknown[],
    ctx: StrategyContext,
  ): string | null {
    if (!node) return null;

    if (node.kind === 'const') {
      // [#34384] The empty `$nin`'s TRUE names the member it was written on. On
      // a joined member it is a leaf a NULL satisfies like the others the leaf
      // arm below guards, so it is evaluated on an existing parent the same
      // way: the last hop's `key = key`, TRUE for an existing parent and
      // UNKNOWN for none. As the bare `1 = 1` it selected the orphans the
      // engine path and `/data` leave out (`cross-object-where.ts`: no parent
      // never matches, whatever the operator). On a base column, or an
      // expression, the constant is the answer. It binds nothing.
      if (node.value && node.member !== undefined) {
        this.resolveFieldSql(cube, node.member, parentTable, joins);
        const parentKey = this.joinedParentKey(cube, node.member, parentTable, joins);
        if (parentKey) return `${parentKey} = ${parentKey}`;
      }
      return node.value ? SQL_CONST_TRUE : SQL_CONST_FALSE;
    }

    if (node.kind === 'relation') {
      // [#20887] Unreachable by construction: {@link canHandle} declines every
      // query that carries a nested-relation condition, reading the same
      // producers this compiler reads. Kept because the failure mode if the two
      // ever disagree is the one #20887 closed — a JOIN that filters by a field
      // the caller may not read, with no cap — and a routing regression must
      // be a loud fault, never that. Deliberately BARE, an undeclared 500: the
      // caller's filter is legal and is served on the engine path, so arriving
      // here is our own drift, not the caller's 400 (the tier and the reasoning
      // of {@link assertNoCrossFieldComparison}).
      throw new Error(
        `[native-sql-strategy] the nested-relation condition on "${node.member}" reached the SQL ` +
        `compiler. It is served by the engine, which reads the related object as the caller — ` +
        `\`canHandle\` declines such a query so it routes to the ObjectQL/engine path; reaching ` +
        `this throw means the decline and this compiler stopped agreeing, which is our bug and ` +
        `must never degrade to a joined statement.`,
      );
    }

    if (node.kind === 'leaf') {
      const colExpr = this.resolveFieldSql(cube, node.member, parentTable, joins);
      // Resolve the (object, column) this member binds against so the value
      // can be coerced to the column's storage form (see buildFilterClause).
      const target = this.resolveStorageTarget(cube, node.member, parentTable, joins.referenceOf);
      const clause = this.buildFilterClause(colExpr, node.operator, node.values, params, ctx, target);
      // A leaf on a joined column is evaluated on an EXISTING parent. The
      // `LEFT JOIN` gives a detail row with no parent a NULL in every joined
      // column, and a leaf a NULL satisfies read that NULL as "the parent's
      // value is missing", selecting the orphan: the escape the shared lowering
      // lays around `$ne` / `$nin` / `$notContains` (`col IS NULL OR …`),
      // `$null: true`, `$eq: null`, `$empty: true`. The engine path and the
      // `/data` nested-relation filter read the parent first, so no parent
      // never matches, whatever the operator (`cross-object-where.ts`); this
      // conjunct is that rule here. Only the operators of
      // {@link NULL_SATISFIED_LEAF_OPERATORS} take it: every other clause is
      // UNKNOWN on a NULL and already leaves the orphan out. A parent that
      // exists with a NULL value still answers its own polarity (#5298). Added
      // only around a clause that bound, so `params` stays aligned.
      //
      // The conjunct is `key = key`, never `key IS NOT NULL`: it is TRUE for an
      // existing parent and UNKNOWN (not FALSE) for an orphan, so the leaf is
      // UNKNOWN there. A `$not` operand reaches this arm with the same leaves
      // (the lowering leaves `$null` / `$empty` / a null `$eq` alone under
      // `$not`, and escapes `$ne` / `$nin` / `$notContains`), and a FALSE leaf
      // would let the `NOT` select the orphan. Under Kleene logic, turning TRUE
      // into UNKNOWN can never turn a FALSE row TRUE, at any depth of `NOT`,
      // `AND` or `OR`, so no row this compile left out before is selected now.
      // Outside a `NOT`, UNKNOWN selects exactly what FALSE selects.
      const parentKey = clause !== null && NULL_SATISFIED_LEAF_OPERATORS.has(node.operator)
        ? this.joinedParentKey(cube, node.member, parentTable, joins)
        : null;
      return parentKey ? `(${clause} AND ${parentKey} = ${parentKey})` : clause;
    }

    if (node.kind === 'not') {
      const inner = this.compileFilterNode(node.child, cube, parentTable, joins, params, ctx);
      // `NOT TRUE ≡ FALSE`. Returning `null` here is what made `{$not: {}}` emit
      // no `WHERE` at all — a filter meaning "no rows" that showed all of them.
      // The normalizer already folds that case into a `const` node; this arm is
      // the same identity applied to anything else that constrains nothing.
      return inner ? `NOT (${inner})` : SQL_CONST_FALSE;
    }

    // Everything committed before this group, so an absorbed `or` can put both
    // back exactly as they were.
    const paramBase = params.length;
    const joinBase = new Map(joins);
    const parts: string[] = [];
    for (const child of node.children) {
      const clause = this.compileFilterNode(child, cube, parentTable, joins, params, ctx);
      if (clause === null) {
        // TRUE: the AND identity, the OR absorber.
        if (node.kind !== 'or') continue;
        params.length = paramBase;
        joins.clear();
        for (const [alias, join] of joinBase) joins.set(alias, join);
        return null;
      }
      parts.push(clause);
    }
    if (parts.length === 0) return null;
    if (parts.length === 1) return parts[0];
    return `(${parts.join(node.kind === 'or' ? ' OR ' : ' AND ')})`;
  }

  private buildFilterClause(
    rawCol: string,
    operator: string,
    // [#5526] `unknown[]`: the author's comparands, at their own types. Every
    // conversion below is one a BOUNDARY demands — `likePattern` because
    // `filter.zod.ts` declares the LIKE comparand a `string`, `coerceTemporal`
    // because a driver cannot bind every JS type — never a guess about which
    // type a string "really" was.
    values: unknown[] | undefined,
    params: unknown[],
    ctx: StrategyContext,
    target: { object: string; field: string },
  ): string | null {
    const opMap: Record<string, string> = {
      equals: '=', notEquals: '!=', gt: '>', gte: '>=', lt: '<', lte: '<=',
      // [#15684 / #15780] For every text operator these entries are the
      // OPERATOR GATE, not the emitted keyword: `text-match-sql.ts` picks
      // `LIKE` or `GLOB` per dialect below. ⛔ Reading these five as the
      // emitted SQL is exactly the mistake #15780 was — `$icontains` was the
      // last row still emitting the keyword written here, together with a
      // `translate()` fold SQLite cannot parse.
      contains: 'LIKE', notContains: 'NOT LIKE',
      startsWith: 'LIKE', endsWith: 'LIKE',
      icontains: 'LIKE',
    };
    /**
     * Where each string operator puts the wildcard. [#5567] The pattern itself is
     * built by the shared `likePattern`, which ESCAPES the comparand — `_` and
     * `%` are LIKE wildcards, so the old inline table quietly turned an author's
     * literal into a pattern (`$contains: '_admin'` also matched `xyadmin`).
     * `objectql-strategy.ts`'s `LIKE_SQL_OPS` carries the same table for the
     * `/analytics/sql` echo of this statement; they move together.
     */
    const likeShape: Record<string, LikeShape> = {
      contains: 'contains', notContains: 'contains',
      startsWith: 'starts', endsWith: 'ends',
      // [#6520] Same wildcard placement as `contains`; the case fold is what
      // differs, and it is applied to both sides of the comparison below.
      icontains: 'contains',
    };

    // Null predicates and the LIKE family read the column as stored — the former
    // is storage-independent, the latter is a substring match on the raw text —
    // so only the value comparisons take the normalised reference.
    if (operator === 'set') return `${rawCol} IS NOT NULL`;
    if (operator === 'notSet') return `${rawCol} IS NULL`;
    // [#20445] `$empty`'s leaf, answered by the field's DECLARED row of the
    // ruled per-type table (null or `''`, null or `[]`, null only) — the host's
    // declared value shape expanded by the spec, compiled per dialect. Reads
    // the column as stored, like the null predicates: emptiness is a property
    // of the stored value, not of its temporal normalisation. Refused, before
    // anything binds, when the host cannot name the declaration.
    if (operator === 'empty' || operator === 'notEmpty') {
      return whereEmptyLeafSql({
        ctx,
        target,
        column: rawCol,
        empty: operator === 'empty',
        bind: (v) => { params.push(v); return `$${params.length}`; },
      });
    }

    // [#36168] A scalar comparison or text operator on a column the host
    // DECLARES multi-valued or JSON-stored would compare the stored JSON
    // serialization (`tags IN ('a')` counts nothing, `$nin` counts the rows it
    // excludes): refused `INVALID_FILTER` / 400 in the data door's words,
    // before anything binds. `contains` / `notContains` (the membership branch
    // below) and the null predicates above are not refused. See
    // `json-column-comparison-refusal.ts`.
    refuseWhereJsonColumnComparison({ ctx, target, operator });

    if (operator === 'in' || operator === 'notIn') {
      if (!values || values.length === 0) return null;
      // Dates can legitimately appear in an `in`/`notIn` set (e.g. a multi-day
      // KPI), so coerce each element to the column's storage form too — same
      // SQLite epoch-vs-text root cause as the scalar operators below.
      const side = whereIntegerColumnComparison(ctx, target, values);
      const placeholders = values.map(v => { params.push(this.coerceTemporal(ctx, target, v)); return side(`$${params.length}`); }).join(', ');
      return `${side(this.temporalColumn(ctx, target, rawCol))} ${operator === 'in' ? 'IN' : 'NOT IN'} (${placeholders})`;
    }

    const sqlOp = opMap[operator];
    if (!sqlOp || !values || values.length === 0) return null;

    // The LIKE family reads the column as stored — a substring/prefix/suffix
    // match is on the raw text — so it keeps the un-normalised reference.
    const shape = likeShape[operator];
    if (shape) {
      // [#14079] …and when what is stored is never text (a declared numeric or
      // boolean column), the contract's constant is the whole predicate:
      // `1 = 0` for the positive operators, `1 = 1` for `notContains`. Asked
      // of the same declared-type hook the read-scope lowering asks, so the
      // query's own `where` and its RLS scope answer one cell one way; the
      // `ObjectQLStrategy` echo of this statement carries the same test.
      // AFTER the comparand fence (`assertCompilableComparand`, at lowering)
      // and before anything binds, so `params` stays aligned.
      const polarity = textOperatorPolarity(operator);
      if (polarity && nonTextColumnResolver(ctx, target.object)?.(target.field)) {
        return polarity === 'negative' ? SQL_CONST_TRUE : SQL_CONST_FALSE;
      }
      // [#20987] On a column the host DECLARES multi-valued or JSON-stored,
      // `contains` / `notContains` are MEMBERSHIP, not a substring of the
      // stored JSON text: the read scope's question, from the same
      // `@objectstack/core` construct `driver-sql` emits. Refused
      // `INVALID_FILTER` / 400 on the `'unknown'` dialect, before anything
      // binds. `null` keeps the text match below. See
      // `contains-membership-sql.ts`.
      if (operator === 'contains' || operator === 'notContains') {
        const membership = whereContainsMembershipSql({
          ctx,
          target,
          column: rawCol,
          value: values[0],
          negate: operator === 'notContains',
          bind: (v) => { params.push(v); return `$${params.length}`; },
        });
        if (membership !== null) return membership;
      }
      // [#15684] The case-EXACT family picks its construct per DIALECT, because
      // a plain `LIKE` folds ASCII case on SQLite and follows the collation on
      // MySQL — admitting rows #4706 Q2 = A excludes. `sqlOp` above still gates
      // the operator into this branch; which KEYWORD it becomes is
      // `text-match-sql.ts`'s answer, not this table's, and the escaping travels
      // with it (the GLOB arm escapes a different character class and binds no
      // `ESCAPE`). A host that wired no dialect hook answers `'unknown'` and
      // keeps the `LIKE` this line always emitted.
      //
      // [#15780] …and `$icontains` (#6520) comes through the SAME call, with
      // `fold` set on that operator ALONE — the rest of the family is
      // case-EXACT by ruling, and a fold reaching them is the #4706 Q2 = A
      // regression `text-operator-case-exactness.test.ts` guards. It has to be
      // per-dialect for a DIFFERENT reason than its neighbours: the fold this
      // line used to emit unconditionally was `translate()`, which SQLite does
      // not have, so the statement failed to PARSE there rather than answering
      // wrong rows — [#16028] including on the `unknown` arm, which is reached
      // by an embedder that simply left the optional `sqlDialect` hook unwired.
      // `objectql-strategy.ts`'s echo carries the same flag on the
      // same single row, so the two keep describing one query.
      //
      // [#5567] Escaped pattern AND an explicit `ESCAPE`, bound together on
      // every LIKE arm: the escaping alone would search for a literal backslash
      // on SQLite (no default escape character there), the clause alone would
      // change nothing. The GLOB arm binds neither — see the construct table.
      return textMatchPredicateSql({
        dialect: sqlDialectFor(ctx, target.object),
        column: rawCol,
        shape,
        value: values[0],
        negate: operator === 'notContains',
        fold: operator === 'icontains',
        bind: (v) => { params.push(v); return `$${params.length}`; },
      });
    }

    // [ADR-0053 D-D1, amended — #5930 step 4] An `lte` compiles the bound it is
    // handed, like every other comparison. A bare-day upper bound means
    // "through that whole day" (#3777) on a `datetime` column, and the shared
    // lowering already rewrote such a bound to `lt` the next day (or, on the
    // last supported day, to `set`) before this compiler saw the tree — with the
    // column's declared type in hand ({@link compileClauses}' `lowering`). An
    // `lte` that reaches this line is on a column declared something else
    // (`date`, text, a number), where the comparison as written is the typed
    // drivers' answer. This compiler kept a type-blind copy of the rule here,
    // which widened a bare day on every column, until #5930 step 4.
    //
    // Coerce so booleans/numbers bind as their native SQL types AND so a
    // relative-date / ISO-string comparand on a SQLite `Field.datetime` column
    // is converted to that column's storage form (#16737: the ONE statement of
    // what that form is lives on `AnalyticsServiceConfig.coerceTemporalFilterValue`
    // — this comment used to name the INTEGER epoch, which #3912 retired as a
    // live write path). Without the coercion a dashboard filter like
    // `assessed_at >= '2025-06-18'` compares an unnormalised comparand against
    // the stored form and is always false → "No rows", even though the rows
    // exist (the confirmed time-series chart bug).
    //
    // [#43343] `side` casts both sides where PostgreSQL would read a fraction
    // as the integer column's type and refuse the statement.
    const side = whereIntegerColumnComparison(ctx, target, [values[0]]);
    params.push(this.coerceTemporal(ctx, target, values[0]));
    return `${side(this.temporalColumn(ctx, target, rawCol))} ${sqlOp} ${side(`$${params.length}`)}`;
  }

  private extractObjectName(cube: Cube): string {
    return cube.sql.trim();
  }

  private buildFieldMeta(query: AnalyticsQuery, cube: Cube): Array<{ name: string; type: string }> {
    const fields: Array<{ name: string; type: string }> = [];
    if (query.dimensions) {
      for (const dim of query.dimensions) {
        const d = this.lookupMember(cube, dim, 'dimension');
        fields.push({ name: dim, type: d?.type || 'string' });
      }
    }
    if (query.measures) {
      for (const m of query.measures) {
        fields.push({ name: m, type: 'number' });
      }
    }
    return fields;
  }
}
