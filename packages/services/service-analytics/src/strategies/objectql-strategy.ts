// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { AnalyticsQuery, AnalyticsResult } from '@objectstack/spec/contracts';
import type { AggregationFunction, Cube } from '@objectstack/spec/data';
// [#8220] The read-scope provenance mark: `withReadScope` below is one of the
// two merge boundaries that stamp it.
import { markFilterSubtreeProvenance } from '@objectstack/spec/data';
import { StandardErrorCode } from '@objectstack/spec/api';
import type { AnalyticsStrategy, StrategyContext, DatasetScopedStrategyContext, RelationGroupAggregateRelation } from './types.js';
import { assertDatasetGroupColumnsDistinct } from '../dataset-group-column-door.js';
import { assertDatasetDateBucketsTemporal, assertDatasetGroupTargetsStored } from '../dataset-date-bucket-door.js';
import {
  declaredDatetimeLowering,
  queryDayZone,
  declaredDateColumn,
  invalidFilterError,
  lowerAnalyticsWhere,
  NO_DATETIME_COLUMNS,
  normalizeAnalyticsFilterTree,
  normalizeDateRangeWindow,
  collectFilterLeaves,
  SQL_CONST_FALSE,
  SQL_CONST_TRUE,
  type NormalizedFilterNode,
} from './filter-normalizer.js';
import { findCrossFieldComparand, isFieldReference, isNowAnchor } from '../comparand-shape.js';
import {
  assertReadScopeAdmittedByEngine,
  assertReadScopeCannotVacate,
  assertReadScopeComparandsRunnable,
  READ_SCOPE_FIXED_READ_LEAF_BRANDS,
  assertReadScopePlaceholdersResolvable,
  compileScopedFilterToSql,
  fixedReadLeafPlanHintSql,
  readScopeInContextDay,
} from '../read-scope-sql.js';
import { nonTextColumnResolver, textOperatorPolarity } from '../non-text-column.js';
import { declaredValueShapeResolver, whereEmptyLeafSql } from '../empty-operator-sql.js';
import { readScopeJsonColumnClassResolver, refuseWhereJsonColumnComparison } from '../json-column-comparison-refusal.js';
// [#20986] The one resolver of the object a relationship-path hop reads.
import { columnObjectOf, relationshipReferenceOf, resolvePathHops, type HopReference, type ResolvedHop } from '../hop-object.js';
import { invalidMemberError, type AnalyticsRequestKey } from '../dataset-refusal.js';
import { filterFieldNames } from '../dataset-next-step.js';
import { scopedMeasureFilter } from '../scoped-measure-key.js';
// A cross-object `where` leaf, served as the engine's nested-relation condition.
import {
  CROSS_OBJECT_JOIN_ROUTE,
  CROSS_OBJECT_WHERE_MAX_HOPS,
  lowerCrossObjectWhere,
  relationshipHoldingSeveral,
  type CrossObjectWhereLowering,
  type CrossObjectWhereReader,
  type ServedCrossObjectLeaf,
  type UnservedCrossObjectLeaf,
} from './cross-object-where.js';
import { projectedDimensions } from '../order-key-door.js';
// [#21316] The package's one row comparator and window, shared with the
// dataset door's post-pass (#3588) — this face orders by it, never by a copy.
import { applyOrdering, applyWindow, dateRangeWindowBounds } from '../dataset-executor.js';
import { type LikeShape } from '../like-pattern.js';
import { whereIntegerColumnComparison } from '../integer-column-comparison-sql.js';
import { textMatchPredicateSql, sqlDialectFor, type AnalyticsSqlDialect } from '../text-match-sql.js';
import { resolveAnalyticsDateRangeString } from '@objectstack/core';
import { explicitDateRangeWindow } from '../date-range-array-arm.js';
import { measureFilterToCompile } from '../measure-filter-in-where.js';
import { declaredCubeFilterMember, declaredCubeMemberKey } from '../cube-member-key.js';
import {
  rebucketCrossObject,
  RESTRICTED_BUCKET,
  RECOMBINABLE_METHODS,
  type CrossObjectDim,
  type MeasureRecombine,
  type RecombinableMethod,
} from './cross-object-rebucket.js';
import { keyedAsGiven } from './related-record-key.js';
// [#21000] The ONE verdict on a cube measure's `type`, shared with
// `NativeSQLStrategy` so the two paths accept and refuse the same set — it
// replaces the custom-SQL partition both used to key on, retired from the
// spec with the three types it named.
// [#21365] `windowClauseSql` is the same rule for the row window: one spelling
// of an offset-only window per dialect, shared with the native face.
// [#25907] `orderClauseSql` likewise for the order and its NULL placement.
import { aggregateOfMeasure, orderClauseSql, windowClauseSql, windowTopSql } from './native-sql-strategy.js';
import { lowerIdentifierQuotes, quoteSqlIdentifier } from '../sql-identifier-quote.js';

/**
 * [#42237] `name` as ONE ANSI identifier in the echo, its `"` doubled: the
 * rule the native face's statement writes its declared names by, so the echo's
 * exit lowering reads each as that one name on MySQL too.
 */
const echoIdentifier = (name: string): string => quoteSqlIdentifier(name, 'unknown');
import { answerWholeGrid, groupCountRequestOf } from '../dataset-group-count.js';
import { answerRelatedReach } from '../dataset-row-restriction.js';

/**
 * [#10861 / commit 399ecad58] Where a member in the cross-object envelope's inventory
 * came from.
 *
 * THREE producers put predicates in front of `engine.aggregate` on this path:
 * the caller's own `where`; the compiled dataset's definition-level `filter`
 * (PR #10758); and — since #10413 phase 2 — a compiled measure's OWN `filter`,
 * lowered onto that measure's `aggregations[].filter` entry (the #10576 contract
 * field). All three are judged by the same envelope check; only the DIAGNOSTIC
 * differs, because they differ in what the reader can go and fix: a request key,
 * a dataset document, or ONE named measure inside that document.
 *
 * A record rather than a bare string tag, because the third producer's
 * diagnostic needs a locator the KEY cannot carry. The view is keyed by RESOLVED
 * FIELD NAME (`account.region`) and the actionable thing for a measure filter is
 * the MEASURE whose filter named it (`west_count`) — two measures in one dataset
 * can name the same field and mean two different edits. Carrying provenance was
 * always this slot's job (#10861); this widens what provenance is allowed to
 * say. It still never reaches a driver.
 */
type FilterMemberOrigin =
  | { kind: 'where' }
  | { kind: 'dataset-filter' }
  | { kind: 'measure-filter'; measure: string };

/** Scalar analytics operators → their SQL spelling (display SQL only). */
const SCALAR_SQL_OPS: Record<string, string> = {
  equals: '=', notEquals: '!=', gt: '>', gte: '>=', lt: '<', lte: '<=',
};

/**
 * The LIKE family: SQL spelling + where each one puts the wildcard.
 *
 * Deliberately the same pair of tables `NativeSQLStrategy.buildFilterClause`
 * carries (`opMap` / `likeShape`), because this file renders a description of
 * the statement THAT compiler produces. Keeping them as one table here is the
 * point of #5333: `startsWith` / `endsWith` were in neither the branch above nor
 * `SCALAR_SQL_OPS`, so they fell to the unmapped exit and the predicate vanished
 * from the echo while the query it documents ran `LIKE 'w%'`.
 *
 * [#5567] The pattern comes from the shared `likePattern`, which ESCAPES the
 * comparand, and the renderer binds an explicit `ESCAPE` alongside it. That is
 * not cosmetic for an echo: the execution this file describes goes through the
 * engine to `driver-sql`, whose `applyLike` has always escaped and bound
 * `ESCAPE`. Rendering the raw comparand meant the echoed statement was WIDER
 * than the query it claims to reproduce whenever the comparand carried a `_` or
 * `%` — the #3601 / #3602 / #3650 failure this render block exists to prevent.
 */
const LIKE_SQL_OPS: Record<string, { shape: LikeShape; fold?: boolean; negate?: boolean }> = {
  // [#15684 / #15780] This table carries NO keyword, deliberately. Every row's
  // construct comes from the DIALECT (`text-match-sql.ts`): `GLOB` on SQLite,
  // `LIKE` over `CAST(… AS BINARY)` on MySQL, plain `LIKE` on Postgres, since a
  // plain `LIKE` is case-exact on Postgres alone. #15684 kept a `sql` field
  // here for the FOLDING row, which was the last row still emitting a keyword
  // written locally — together with the `translate()` fold that could not parse
  // on SQLite. #15780 moved that row onto the table too, so the field had no
  // reader left, and a dead field named `sql` sitting beside a compiler is an
  // invitation to read it as the emitted keyword.
  //
  // What survives here is only what the construct table cannot derive from the
  // operator name: which POLARITY the row is (`negate`) and whether it FOLDS
  // (`fold`), each spelled once. `fold` is on `icontains` ALONE — the four
  // above it are case-SENSITIVE by ruling (#4706 Q2 = A).
  contains: { shape: 'contains' },
  notContains: { shape: 'contains', negate: true },
  startsWith: { shape: 'starts' },
  endsWith: { shape: 'ends' },
  icontains: { shape: 'contains', fold: true },
};

/** One cross-object grouping dimension planned for FK-expand (#3654). */
interface CrossObjectPlanDim {
  /** The caller's dimension name (output key), e.g. `region`. */
  outputName: string;
  /** The base lookup FK column to group the base aggregate by, e.g. `account`. */
  fkField: string;
  /** The related object's attribute to resolve the FK to, e.g. `region`. */
  attr: string;
  /** The related object name (join target), e.g. `crm_account`. */
  refObject: string;
}

interface CrossObjectPlan {
  crossDims: CrossObjectPlanDim[];
}

/**
 * [#29304] The engine's refusal of a VIRTUAL (`formula`) attribute on the
 * cross-object path, judged by the service's copy
 * (`dataset-date-bucket-door.ts` `assertDatasetGroupTargetsStored`) on the
 * keys that path's FK-resolve aggregate hands the related object
 * (`resolveFkAttr`: `groupBy: ['id', attr]`). The engine refuses that
 * aggregate, but only once a base row carries a key to resolve: an empty base
 * served the dimension, and the echo, which runs nothing, rendered a `LEFT
 * JOIN` grouping by a column no table stores. Called by both, after the base
 * keys are judged, so the query and its echo give one answer on any data. A
 * host that wired no field types is not judged.
 */
function assertCrossObjectAttrsStored(plan: CrossObjectPlan | null | undefined, ctx: StrategyContext): void {
  const declared = (ctx as DatasetScopedStrategyContext).declaredFieldType;
  if (!plan || typeof declared !== 'function') return;
  for (const cd of plan.crossDims) {
    if (cd.attr === 'id') continue;
    assertDatasetGroupTargetsStored(cd.refObject, ['id', cd.attr], (field) => declared.call(ctx, cd.refObject, field));
  }
}

/**
 * Why the echo of a date bucket refuses: the in-memory zone, or no driver
 * expression for the bucket (with the dialect the host names, `'unknown'` when
 * it names none).
 */
type BucketEchoRefusalCause = { zone: string } | { dialect: AnalyticsSqlDialect };

/**
 * The echo of a date bucket that no driver expression stands for: it refuses
 * rather than print one.
 *
 * [#21647] One rule. `generateSql` prints a date-bucketed dimension only in
 * the expression the driver itself renders for it (the `dateBucketSql` hook),
 * at a UTC or unset `timezone`. Everything else refuses here, and the
 * refusal names its cause:
 *
 * - [#21630] **A non-UTC `timezone` the engine buckets in memory.** The
 *   engine buckets it on that zone's calendar in JS (ADR-0053 Phase 2 D2;
 *   `tzRequiresInMemory` in objectql's `engine-delete-and-aggregate.ts`): the
 *   driver only fetches the rows, and no statement the database runs groups by
 *   those keys. [#33697] Since D2's amendment that is every driver but one
 *   declaring `supports.zonedDateBucketing` (PostgreSQL), and on that one a
 *   zone the runtime resolves to no IANA area/location name (`+08:00`,
 *   `EST5EDT`); for a resolved area/location zone there, the hook answers the
 *   zoned expression the database groups by and the echo prints it. The
 *   `date_trunc('<granularity>', col)` this used to print groups on the
 *   database SESSION's calendar where it runs at all. Measured on PostgreSQL
 *   16.14 with the server at `Asia/Shanghai`, it answered timestamp keys such
 *   as `2025-12-31T16:00:00.000Z` where the face answers `2026-01`, and at
 *   `America/New_York` it grouped 20 and 8 where the face groups 27 and 1.
 * - [#21647] **No driver expression for the bucket, on every driver.** The
 *   hook answers nothing: a driver that runs no SQL (`driver-memory`, whose
 *   bucket the engine computes in memory; `driver-mongodb`, which buckets in
 *   its own aggregation pipeline), a SQL driver with no expression for the
 *   granularity (the engine buckets it in memory), or a host that wires no
 *   hook. The echo used to print `date_trunc` there and call it
 *   representative. Measured on `driver-memory` at UTC, the face answered
 *   `2026-01` and `2026-W02` from rows the driver only fetched, while both
 *   faces printed `date_trunc('month', closed_at)`, a statement nothing ran.
 *   [#21595] SQLite, which has no `date_trunc` at all, was the first case of
 *   this arm.
 *
 * `NOT_IMPLEMENTED` / 501, for the reason `driver-sql`'s own bucket refusal
 * gives: the query is spelled correctly and served, and the gap is the
 * backend's. `refusal: true` declares the 501 a deliberate refusal addressed
 * to the caller (`ApiErrorSchema.refusal`), so the boundaries keep its message
 * instead of withholding it as a fault.
 *
 * The reach is the cross-field decline's: `execute()` calls `generateSql`
 * inside a `try`, so `/analytics/query` still serves the rows and carries no
 * `sql`, and the dry run (`/analytics/sql`) refuses. Both are within the
 * declared response contracts: `sql` is optional on the query answer, and the
 * dry run answers in the error envelope.
 */
function bucketEchoRefused(dimension: string, granularity: string, cause: BucketEchoRefusalCause): Error {
  const err = new Error(
    `[analytics] cannot render display SQL for the "${granularity}" bucket of "${dimension}"` +
      ('zone' in cause
        ? ` with timezone "${cause.zone}". The query itself is SERVED: the engine buckets it in memory on that ` +
          `zone's calendar, because this datasource's driver does not bucket that zone in the database, so no ` +
          `statement the database runs groups by those bucket keys. (A driver that declares zone-aware ` +
          `bucketing, such as PostgreSQL, does, for a zone the runtime resolves to an IANA area/location name, ` +
          `and this dry run then prints its expression.) Refusing rather than printing one that groups on ` +
          `another calendar. Run the query itself (/analytics/query) to get its rows; with timezone "UTC", ` +
          `this dry run renders the expression the driver groups the bucket by, where the driver has one.`
        : (cause.dialect === 'unknown'
            ? `: the driver behind this datasource names no SQL dialect and renders no expression for it. A ` +
              `driver that runs no SQL, such as the in-memory or MongoDB driver, buckets it without one: the ` +
              `engine in memory, MongoDB in its own aggregation pipeline. A host that wires no dateBucketSql hook ` +
              `cannot ask its driver at all.`
            : `: no SQL expression for it is known on this "${cause.dialect}" datasource. Either its driver ` +
              `renders none for this granularity, and the engine buckets it in memory, or this host wires no ` +
              `dateBucketSql hook to ask the driver.`) +
          ` The query itself is SERVED. Refusing rather than printing a bucket expression nothing here ran: ` +
          `this dry run prints only the expression the driver itself groups the bucket by. Run the query itself ` +
          `(/analytics/query) to get its rows.`),
  ) as Error & { code?: string; status?: number; refusal?: true };
  err.code = StandardErrorCode.enum.NOT_IMPLEMENTED;
  err.status = 501;
  err.refusal = true;
  return err;
}

/**
 * [#33697] How the echo reads a query's `timezone` for its date buckets: the
 * way `engine.aggregate` reads it (objectql `judgeBucketZone`,
 * `engine-delete-and-aggregate.ts`; ADR-0053 Phase 2 D2 as amended), through
 * the runtime's own resolution. Restated here because the engine's predicate
 * is not reachable from this package; `objectql-echo-bucket-enumeration.test.ts`
 * holds the two together.
 *
 * - `utc` — unset, empty, or a name that resolves to `UTC`.
 * - `area` — resolves to an IANA area/location name (contains `/`), `zone`
 *   being that resolved name: pushed down to a driver declaring
 *   `supports.zonedDateBucketing`, in memory on every other.
 * - `memory` — the runtime cannot resolve it, or it resolves to an offset or
 *   an abbreviation with no `/`: in memory on every driver.
 */
function echoBucketZone(timezone: string | undefined):
  { kind: 'utc' } | { kind: 'area'; zone: string } | { kind: 'memory' } {
  if (timezone === undefined || timezone === '' || timezone === 'UTC') return { kind: 'utc' };
  let resolved: string;
  try {
    resolved = new Intl.DateTimeFormat('en-US', { timeZone: timezone }).resolvedOptions().timeZone;
  } catch {
    return { kind: 'memory' };
  }
  if (resolved === 'UTC') return { kind: 'utc' };
  return resolved.includes('/') ? { kind: 'area', zone: resolved } : { kind: 'memory' };
}

/** One `engine.aggregate` group key: a column, or a column bucketed by a granularity. */
export type AggregateGroupKey = string | { field: string; dateGranularity: string };

/**
 * The refusal of a cross-object `where` leaf this strategy leaves dotted
 * (`cross-object-where.ts`): `INVALID_FIELD` / 400 naming the member and the
 * `where`, as every cross-object refusal here is, with the reason this leaf
 * cannot be served exactly, what to write instead, and where the dotted form
 * is evaluated by a join.
 */
function unservedCrossObjectFilterRefused(field: string, leaf: UnservedCrossObjectLeaf, cube: string): Error {
  const head = `[Analytics] ObjectQLStrategy cannot evaluate the cross-object filter ("${field}")`;
  const served =
    'this strategy evaluates a cross-object filter by reading the related object as the caller ' +
    'and matching the relation field against the ids that read returns';
  let why: string;
  switch (leaf.reason) {
    case 'multi-hop':
      why =
        `: it traverses ${field.split('.').length - 1} relationships, and ${served}, up to ` +
        `${CROSS_OBJECT_WHERE_MAX_HOPS} relationships deep (ADR-0071's hop limit). Filter on a field ` +
        `at most ${CROSS_OBJECT_WHERE_MAX_HOPS} relationships away instead, or remove the filter.`;
      break;
    case 'negated':
      why =
        ` under a $not: ${served}, and negating that match would select every row whose related ` +
        `record is absent or one the caller cannot read. Put the negation inside the leaf instead ` +
        `({ "${field}": { "$ne": … } } or { "${field}": { "$nin": [ … ] } }), which is evaluated on ` +
        `the related records the caller can read.`;
      break;
    case 'field-reference':
      why =
        ` with a { "$field" } comparand: ${served}, so the reference would name a column of the ` +
        `related object, while this spelling reads as a comparison with the queried row's own ` +
        `column. Compare the related field with a value instead.`;
      break;
    case 'join-target':
      why =
        `: the cube joins "${field.split('.')[0]}" onto "${leaf.joined}", but the field declares ` +
        `"${leaf.declared}" as its reference, and ${served}, which is the declared reference. ` +
        `Align the cube's join with the field's reference.`;
      break;
  }
  return invalidMemberError(`${head}${why} ${CROSS_OBJECT_JOIN_ROUTE}`, { member: field, param: 'where', cube });
}

/**
 * The SQL echo's refusal of a cross-object `where` leaf `execute()` serves
 * through the engine's related read — the authored nested-relation form's echo
 * refusal (`renderFilterNodeSql`), in words that name the dotted member the
 * caller wrote.
 */
function crossObjectEchoRefused(leaf: ServedCrossObjectLeaf): Error {
  const segments = leaf.field.split('.');
  const nested = segments.reduceRight(
    (inner, key, i) => (i === segments.length - 1 ? `{ "${key}": … }` : `{ "${key}": ${inner} }`), '',
  );
  return invalidFilterError(
    `[analytics] cannot render display SQL for the cross-object filter "${leaf.member}". The query ` +
    `itself is answered by the engine, as the nested-relation condition ${nested}: it reads "${leaf.object}" as the caller, with that object's row scope and ` +
    `field permissions, and keeps the rows whose "${leaf.relation}" is a record that read admits. ` +
    `No statement printed here reproduces that read. Run the query itself ` +
    `(/analytics/query) for its rows.`,
  );
}

/**
 * [#28692, #28744] Append `item` to an `engine.aggregate` `groupBy` unless an
 * identical key is already there: the same column, or the same column bucketed
 * at the same granularity. Several dimensions can read one column (two dataset
 * dimensions declared over it, a relationship's FK column under each dimension
 * through it), and they share its one group, which every dimension name is
 * mapped from afterwards. The engine refuses a `groupBy` naming a column twice
 * (`INVALID_QUERY`), and that refusal stands for a caller that really asks for
 * two values under one name: the column raw beside its bucket, or two buckets
 * of it, are different keys, so both are handed on and the engine refuses them.
 */
function pushGroupKey(groupBy: AggregateGroupKey[], item: AggregateGroupKey): void {
  const same = (a: (typeof groupBy)[number]) =>
    typeof a === 'string' || typeof item === 'string'
      ? a === item
      : a.field === item.field && a.dateGranularity === item.dateGranularity;
  if (!groupBy.some(same)) groupBy.push(item);
}

/**
 * The member `member` resolves to in `cube`'s `kind` bag: the declared key it
 * names ({@link declaredCubeMemberKey}, the one rule the door's gates read too),
 * or (for a dotted dimension that names none) a synthetic relation traversal.
 * Module-level because it reads only the cube; `ObjectQLStrategy.lookupMember`
 * is this function.
 */
function lookupCubeMember(
  cube: Cube,
  member: string,
  kind: 'dimension' | 'measure',
): { sql: string; type?: string } | undefined {
  const bag = kind === 'dimension' ? cube.dimensions : cube.measures;
  const key = declaredCubeMemberKey(cube, bag, member);
  if (key !== undefined) return bag[key];
  if (kind === 'dimension' && member.includes('.')) return { sql: member, type: 'string' };
  return undefined;
}

/**
 * [#31880] The definition a FILTER member resolves to: the declared member it
 * names across both bags ({@link declaredCubeFilterMember}: dimensions, then
 * measures, the where gate's order), else — for a dotted one — the synthetic
 * relation traversal. `NativeSQLStrategy.lookupFilterMember` is the same
 * reading, so `CUBE.total` filters the measure's column on both strategies
 * exactly as `total` does.
 */
function lookupCubeFilterMember(cube: Cube, member: string): { sql: string; type?: string } | undefined {
  const declared = declaredCubeFilterMember(cube, member);
  if (declared) return declared.kind === 'dimension' ? cube.dimensions[declared.key] : cube.measures[declared.key];
  return lookupCubeMember(cube, member, 'dimension');
}

/**
 * The column `member` reads on the base object; `ObjectQLStrategy.resolveFieldName` is this function.
 * `'any'` is a filter member's reading ({@link lookupCubeFilterMember}).
 * Module-level, and not exported from the package root, so the draft preview names the members over a
 * column with the strategy's own reading (`assertDatasetGroupColumnsDistinct`).
 */
export function resolveCubeFieldName(cube: Cube, member: string, kind: 'dimension' | 'measure' | 'any'): string {
  if (kind === 'any') {
    const entry = lookupCubeFilterMember(cube, member);
    return entry ? entry.sql.replace(/^\$/, '') : member;
  }
  if (kind === 'dimension') {
    const dim = lookupCubeMember(cube, member, 'dimension');
    if (dim) return dim.sql.replace(/^\$/, '');
  }
  if (kind === 'measure') {
    const measure = lookupCubeMember(cube, member, 'measure');
    if (measure) return measure.sql.replace(/^\$/, '');
  }
  // [#31842] Undeclared: the member itself. A dotted one is a relationship
  // path, never its second segment read as a base column.
  return member;
}

/** The object an aggregate over `cube` runs on; `ObjectQLStrategy.extractObjectName` is this function. */
export function aggregateObjectOf(cube: Cube): string {
  return cube.sql.trim();
}

/**
 * [#28799] Every granularity `query.timeDimensions` asks of each dimension, in
 * request order, keyed by the dimension as spelled. A dimension asked at two
 * granularities keeps both, so the group-key builders hand the engine both
 * buckets and its duplicate-column refusal answers the pair. A map of one
 * granularity per dimension kept the last entry and dropped the other
 * silently: `month` then `year` was served as one `year` bucket.
 */
function granularitiesByDimension(query: AnalyticsQuery): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const td of query.timeDimensions ?? []) {
    if (!td.granularity) continue;
    const grans = out.get(td.dimension);
    if (grans) grans.push(td.granularity);
    else out.set(td.dimension, [td.granularity]);
  }
  return out;
}

/**
 * The `engine.aggregate` `groupBy` the strategy's direct path hands the engine
 * for `query`, in order: one key per `dimensions` entry, then one per bucketed
 * `timeDimensions` entry not also listed there, each named once
 * ({@link pushGroupKey}).
 *
 * [#28765] Module-level, and not exported from the package root, so the draft
 * preview, which hands no engine anything, judges the same keys at the same
 * positions and refuses a selection the live faces refuse with their words
 * (`assertDatasetGroupColumnsDistinct`, #28798). It reads only the cube.
 */
export function aggregateGroupKeys(query: AnalyticsQuery, cube: Cube): AggregateGroupKey[] {
  // Build groupBy from dimensions, honouring `timeDimensions` granularity.
  // A date dimension with a granularity becomes a STRUCTURED groupBy item
  // `{ field, dateGranularity }` — which `engine.aggregate()` buckets (the
  // driver's own SQL expression, or in memory). Without this the ObjectQL
  // path grouped raw timestamps (one bucket per row) and date-bucketed
  // dataset widgets never matched their legacy `categoryGranularity`
  // counterpart.
  const gransByDim = granularitiesByDimension(query);
  // [#28744] Each group key is named once (see {@link pushGroupKey}): two
  // dimensions over one column (`region`, and `zone` declared over `region`)
  // share its group, and the row mapping in `ObjectQLStrategy.execute` keys
  // the answer by every dimension name over it. [#28799] A dimension asked at
  // two granularities yields both buckets, which the engine refuses.
  const groupBy: AggregateGroupKey[] = [];
  if (query.dimensions && query.dimensions.length > 0) {
    for (const dim of query.dimensions) {
      const field = resolveCubeFieldName(cube, dim, 'dimension');
      const grans = gransByDim.get(dim) ?? [];
      if (grans.length === 0) pushGroupKey(groupBy, field);
      for (const gran of grans) pushGroupKey(groupBy, { field, dateGranularity: gran });
      gransByDim.delete(dim);
    }
  }
  // Time dimensions not also listed in `dimensions` still bucket + group.
  for (const [dim, grans] of gransByDim) {
    const field = resolveCubeFieldName(cube, dim, 'dimension');
    for (const gran of grans) pushGroupKey(groupBy, { field, dateGranularity: gran });
  }
  return groupBy;
}

/**
 * The `engine.aggregate` `groupBy` the strategy's cross-object path hands the
 * engine for `query`, and the base group columns its re-bucket carries
 * verbatim. A cross-object dimension becomes its base FK column; base and time
 * dimensions are keyed as on the direct path ({@link aggregateGroupKeys}).
 *
 * [#28841] Module-level, so `executeCrossObject` and the `/analytics/sql` echo
 * judge the same keys. It reads only the cube and the plan.
 */
function crossObjectGroupKeys(
  query: AnalyticsQuery,
  cube: Cube,
  crossByDim: ReadonlyMap<string, CrossObjectPlanDim>,
): { groupBy: AggregateGroupKey[]; baseDimFields: string[] } {
  // [#28799] Every granularity of each dimension, as in `aggregateGroupKeys`.
  const gransByDim = granularitiesByDimension(query);
  const groupBy: AggregateGroupKey[] = [];
  const baseDimFields: string[] = [];
  for (const dim of query.dimensions ?? []) {
    const cd = crossByDim.get(dim);
    if (cd) {
      // [#28692] Once per FK column: two dimensions through one relationship
      // (`account.id` and `account.name`, or `account` beside `account.name`)
      // share it, and the engine refuses a groupBy naming a column twice
      // (`INVALID_QUERY`), where the native strategy served the groups. The
      // re-bucket reads the one column for each dimension.
      pushGroupKey(groupBy, cd.fkField);
      continue;
    }
    const field = resolveCubeFieldName(cube, dim, 'dimension');
    const grans = gransByDim.get(dim) ?? [];
    // …and so is a base column two dimensions read: the FK column itself
    // (`account` beside `account.name`), or one column under two dimension
    // names (`region`, `zone` over `region`, #28744).
    if (grans.length === 0) pushGroupKey(groupBy, field);
    for (const gran of grans) pushGroupKey(groupBy, { field, dateGranularity: gran });
    baseDimFields.push(field);
    gransByDim.delete(dim);
  }
  for (const [dim, grans] of gransByDim) {
    const field = resolveCubeFieldName(cube, dim, 'dimension');
    for (const gran of grans) pushGroupKey(groupBy, { field, dateGranularity: gran });
    baseDimFields.push(field);
  }
  return { groupBy, baseDimFields };
}

/**
 * ObjectQLStrategy — Priority 2
 *
 * Translates an analytics query into an ObjectQL `engine.aggregate()` call.
 * This path works with any driver that supports the ObjectQL aggregate AST
 * (Postgres, Mongo, SQLite, etc.) without requiring raw SQL access.
 */
export class ObjectQLStrategy implements AnalyticsStrategy {
  readonly name = 'ObjectQLStrategy';
  readonly priority = 20;

  canHandle(query: AnalyticsQuery, ctx: StrategyContext): boolean {
    if (!query.cube) return false;
    const caps = ctx.queryCapabilities(query.cube);
    return caps.objectqlAggregate && typeof ctx.executeAggregate === 'function';
  }

  async execute(query: AnalyticsQuery, ctx: StrategyContext): Promise<AnalyticsResult> {
    const cube = ctx.getCube(query.cube!)!;
    const objectName = this.extractObjectName(cube);

    const groupBy = aggregateGroupKeys(query, cube);

    // The compiled dataset's own scope (#10298 / PR #10758), read ONCE and
    // reused below for both the per-measure aggregation filter (#10413 phase
    // 2) and the whole-call dataset-level conjunct (#10413 phase 1).
    // `undefined` for a cube that is not a compiled dataset, which is why an
    // inferred or manifest cube compiles unchanged.
    const datasetScope = (ctx as DatasetScopedStrategyContext).getDatasetScope?.(query.cube!);

    // [ADR-0053 D-D1, amended — #5930 steps 3 and 4] The column-type reader the
    // `where` door's shared lowering applies at the three filter positions this
    // path hands the engine (item 7): a member is `datetime` when the column it
    // binds against is declared so. The engine seam lowers the same filter
    // again with the object's own field map, and the lowering is idempotent. A
    // column the host cannot name a type for is left as written: the engine's
    // seam reads the declaration this one cannot (and applies item 7's
    // type-blind reading itself to an object with no field map).
    const lowering = declaredDatetimeLowering(
      ctx,
      (member) => this.resolveStorageTarget(cube, member, objectName, relationshipReferenceOf(ctx)),
      'as-written',
      queryDayZone(query, ctx),
    );

    // Build aggregations from measures.
    //
    // [#10413 phase 2] A measure's own `filter` (`stage: 'closed_won'`) lowers
    // into the ONE aggregation it belongs to, via the per-aggregation `filter`
    // #10576 added to the contract (SQL `FILTER (WHERE …)` semantics,
    // `engine.aggregate`'s `aggregations[].filter`) — never into the whole-call
    // filter below, which would narrow EVERY measure and trade a wrong
    // `won_count` for a wrong `opp_count` as well. `filterNodeToCondition`
    // returns `null` for a filter that constrains nothing (an empty object),
    // matching the engine's own "empty filter is vacuous" convention — so a
    // vacuous measure filter adds no `filter` key rather than an empty one.
    // [#33878] On the dataset door the filter is already in this query's `where`
    // and the query says so: no second copy (`measure-filter-in-where.ts`).
    const aggregations: Array<{ field: string; method: AggregationFunction; alias: string; filter?: Record<string, unknown> }> = [];
    if (query.measures && query.measures.length > 0) {
      for (const measure of query.measures) {
        const { field, method } = this.resolveMeasureAggregation(cube, measure);
        const measureFilter = measureFilterToCompile(query, datasetScope, measure, cube.name);
        const filterCondition = measureFilter
          ? this.filterNodeToCondition(normalizeAnalyticsFilterTree({ where: measureFilter }, lowering), cube)
          : null;
        aggregations.push(
          filterCondition
            ? { field, method, alias: measure, filter: filterCondition }
            : { field, method, alias: measure },
        );
      }
    }

    // Build the engine filter. Every predicate — the caller's `where` and the
    // time-dimension windows alike — is contributed through
    // `mergeFilterOperand`, because one field routinely carries MULTIPLE
    // operators (a range `{$gte, $lte}` on `close_date`) and a plain assignment
    // would keep only the last.
    const filter: Record<string, unknown> = {};
    // Operands that cannot merge into their field's entry without one silently
    // replacing the other; ANDed in below so the engine intersects them.
    const conjuncts: Record<string, unknown>[] = [];
    // A cross-object leaf in the caller's `where` reaches the engine as the
    // nested-relation condition it serves (`cross-object-where.ts`); a leaf this
    // path cannot serve exactly stays dotted, for `planCrossObject` to refuse.
    const served = this.servedWhere(cube, query, ctx);
    // [#33626] …and the dataset's own `filter` alike.
    const servedScope = this.servedScope(cube, query, ctx);
    this.applyFilterNode(normalizeAnalyticsFilterTree(served.query, lowering), cube, filter, conjuncts);
    // #3650 — and the time-dimension WINDOWS, through the SAME merge, so a
    // `dateRange` and a caller `where` bound on one field compose instead of
    // clobbering each other.
    const dateColumn = declaredDateColumn(
      ctx,
      (member) => this.resolveStorageTarget(cube, member, objectName, relationshipReferenceOf(ctx)),
    );
    for (const { field, bounds } of this.dateRangeBounds(cube, query, dateColumn)) {
      const extra = this.mergeFilterOperand(filter, field, bounds);
      if (extra) conjuncts.push(extra);
    }
    // [#10413 phase 1] The compiled dataset's OWN scope — the half of the
    // declaration the Cube model has no room for, read from the same channel
    // `NativeSQLStrategy` reads it from (#10298). This door addresses the
    // REGISTERED CUBE directly and never passes through `DatasetExecutor`, so
    // the definition-level `filter` reached `engine.aggregate` nowhere: the call
    // went out with no `filter` key at all and every measure aggregated the
    // whole table, while the dashboard door — same cube, same measure names —
    // answered the scoped numbers. `undefined` for a cube that is not a compiled
    // dataset, which is why an inferred or manifest cube compiles unchanged.
    // (`datasetScope` itself is computed once, above, and reused for the
    // per-measure lowering the aggregations loop just did.)
    //
    // ANDed as its own conjunct rather than merged key by key, for the reason
    // `withReadScope` gives below: the caller's `where` and the dataset's scope
    // can name the SAME field, and a spread would let one silently overwrite the
    // other. Placed before the `$and` fold, so it travels on the cross-object
    // path (`executeCrossObject`) as well as the direct one.
    //
    // This is the WHOLE-CALL half only — `datasetScope.measureFilters` is
    // handled separately, above, on the aggregations themselves (#10413 phase
    // 2 / #10576): an aggregation is `{ field, method, alias, filter? }`, and
    // folding a measure filter into THIS whole-call filter instead would
    // narrow EVERY measure, trading a wrong `won_count` for a wrong
    // `opp_count` as well.
    if (servedScope.filter) {
      // `null` = constrains nothing, which is the AND identity — nothing to add,
      // and nothing invented for a filter that says nothing.
      const scopeCondition = this.filterNodeToCondition(
        normalizeAnalyticsFilterTree({ where: servedScope.filter }, lowering),
        cube,
      );
      if (scopeCondition) conjuncts.push(scopeCondition);
    }
    if (conjuncts.length > 0) {
      filter.$and = [...(Array.isArray(filter.$and) ? filter.$and : []), ...conjuncts];
    }

    // #3654 — classify cross-object references. A cross-object DIMENSION within
    // the supported envelope is served by an FK-expand (`executeCrossObject`);
    // a cross-object `where` leaf of up to three hops (and the dataset's own
    // `filter`'s, #33626) already reached `filter` as the
    // engine's nested-relation condition (`servedWhere`, above); everything the
    // engine cannot serve (cross-object measures, a `where` leaf `servedWhere`
    // left dotted, multi-hop, non-recombinable measures) is REJECTED by `planCrossObject` —
    // the engine has no join, and a silent mis-bucket is worse than a loud
    // error. `null` ⇒ the query is base-only and takes the direct path below.
    //
    // [#10759] Judged on {@link filterMemberView} — EVERY member the `where`
    // touches — and NOT on the engine filter built above. The engine filter is
    // the wrong instrument for this question: an AND-ed leaf lands at its top
    // level and is seen, but anything structural (an `$or`, a `$not`, a nested
    // `$and` that cannot merge) is folded into `filter.$and`, so the only key
    // `planCrossObject` could see for it was the literal `$and` — never a
    // cross-object field name. A cross-object reference inside a combinator was
    // therefore invisible HERE while `generateSql()` — which has always asked
    // the flattened question — refused it, and the two doors answered
    // differently for one query. `/analytics/query` reached `engine.aggregate`
    // with a predicate the engine cannot join and silently mis-bucketed it,
    // which is the exact outcome #3654's loud refusal exists to prevent.
    const plan = this.crossObjectPlanOf(cube, query, served, servedScope.filter, ctx);
    if (plan) {
      return this.executeCrossObject(cube, query, aggregations, filter, plan, ctx);
    }

    // [#28798] A selection asking one column for two values under one name is
    // refused here, in the dataset's words, before the engine refuses the same
    // keys with a prescription (`alias`) no dataset selection can spell. Right
    // before the call, so every refusal above keeps its precedence.
    assertDatasetGroupColumnsDistinct(objectName, groupBy, query, (m) => this.resolveFieldName(cube, m, 'dimension'));

    // ADR-0021 D-C — the base object's read scope (tenant + RLS) MUST be ANDed
    // in before the query leaves the strategy (#3597). A base-only query has a
    // single object in play, so one base-object scope is sufficient here.
    const aggregateInput = {
      // Structured groupBy items ({field, dateGranularity}) pass through the
      // executeAggregate bridge to engine.aggregate, which buckets them. The
      // contract types groupBy as string[]; the cast carries the richer shape.
      groupBy: groupBy.length > 0 ? (groupBy as unknown as string[]) : undefined,
      aggregations: aggregations.length > 0 ? aggregations : undefined,
      filter: this.withReadScope(objectName, filter, ctx, query.timezone),
      // ADR-0053 Phase 2 (D2): forward the reference tz so date buckets resolve
      // on that zone's calendar days. A non-UTC zone makes the engine bucket
      // in-memory (uniform across drivers); UTC/unset keeps the DB fast path.
      timezone: query.timezone,
      // ADR-0021 D-C (#3602): the second belt. `withReadScope` above is this
      // layer's own scoping; handing the engine the context makes ITS middleware
      // inject RLS too, so a future strategy that forgets `withReadScope` still
      // cannot read across tenants. Without it the operation reaches the engine
      // principal-less, which plugin-security used to let through — the #3597
      // shape — and since ADR-0096 D5 refuses.
      context: ctx.context,
    };
    // [order and cut] A top-N is ordered and cut by the database where the
    // engine can serve that (`readOrderCut`); declined, the face reads every
    // group, as it always has, and cuts in memory.
    const cut = await this.readOrderCut(query, cube, objectName, aggregateInput, ctx);
    const rows = cut?.rows ?? await ctx.executeAggregate!(objectName, aggregateInput);

    // Remap short field names back to cube-qualified names. Driven by
    // `projectedDimensions`, so a `timeDimensions`-only bucket — grouped by
    // just above, and therefore present in `row` — reaches the caller instead
    // of being silently dropped (#4033).
    const mappedRows = rows.map(row => {
      const mapped: Record<string, unknown> = {};
      for (const dim of this.projectedDimensions(query)) {
        const shortName = this.resolveFieldName(cube, dim, 'dimension');
        if (shortName in row) mapped[dim] = row[shortName];
      }
      if (query.measures) {
        for (const m of query.measures) {
          // Alias was set to the full measure name
          if (m in row) mapped[m] = row[m];
        }
      }
      return mapped;
    });

    const fields = this.buildFieldMeta(query, cube);
    // Echo the SQL the query stands for alongside the rows (#3588). `NativeSQLStrategy`
    // returns the statement it actually ran, and dataset responses surface that
    // string — it is how an author checks what their widget compiled to. This
    // path builds an AST, so it had nothing to echo, and the `sql` field simply
    // vanished from the response whenever a query was date-bucketed (native SQL
    // declines granularity, handing those queries here). An author reading the
    // response then couldn't tell "bucketing is not implemented" from "this
    // strategy doesn't report". Best-effort: rendering is a debugging aid and
    // must never fail a query that already ran.
    let sql: string | undefined;
    try {
      sql = (await this.generateSql(query, ctx)).sql;
    } catch {
      sql = undefined;
    }
    const answer = cut ? this.windowServedCut(query, mappedRows, cut.totalGroups) : this.orderAndWindow(query, mappedRows);
    return sql ? { rows: answer, fields, sql } : { rows: answer, fields };
  }

  /**
   * [order and cut] The query's top-N read as the database's own ordered and
   * cut statement (objectql `aggregate-order-cut.ts`): `order` becomes the
   * engine's `orderBy` over the aggregated row's columns, the cut is `offset +
   * limit` groups, and the count of groups before it comes back with them. A
   * text order is the database's (its collation, NULL last) — the order the
   * native face's `ORDER BY` gives, ruled for this face too (arm A of the
   * maintainer's ruling on the top-N card).
   *
   * `undefined` — and the caller reads every group and cuts in memory
   * ({@link orderAndWindow}) — when there is nothing to cut (no `limit`), an
   * order key names no column of the row, the host wires no seam, or the
   * engine declines: a driver that compiles no cut (memory, MongoDB, OData),
   * a date bucket or zone the driver does not compile, a measure filter it
   * does not evaluate. The request is declinable, so no refusal reaches the
   * caller. A label-ordered key (a select or lookup dimension ordered by its
   * display label) never reaches here: the dataset executor orders those in
   * memory and hands this face no window (`canPushDownWindow`).
   */
  private async readOrderCut(
    query: AnalyticsQuery,
    cube: Cube,
    objectName: string,
    input: Parameters<NonNullable<StrategyContext['executeAggregate']>>[1],
    ctx: StrategyContext,
  ): Promise<{ rows: Record<string, unknown>[]; totalGroups: number } | undefined> {
    const seam = (ctx as DatasetScopedStrategyContext).executeOrderCutAggregate;
    if (typeof seam !== 'function' || query.limit == null) return undefined;
    const limit = (query.offset != null && query.offset > 0 ? query.offset : 0) + query.limit;
    if (!Number.isInteger(limit) || limit < 1) return undefined;
    const dimensions = new Set(this.projectedDimensions(query));
    const measures = new Set(query.measures ?? []);
    const orderBy: Array<{ field: string; order: 'asc' | 'desc' }> = [];
    for (const [member, order] of Object.entries(query.order ?? {})) {
      const field = measures.has(member) ? member
        : dimensions.has(member) ? this.resolveFieldName(cube, member, 'dimension') : undefined;
      if (field === undefined) return undefined;
      // A second key on a column already ordered breaks no tie: dropped, as
      // the comparator would pass over it.
      if (!orderBy.some((k) => k.field === field)) orderBy.push({ field, order });
    }
    const answer = await seam.call(ctx, objectName, input, { orderBy, limit });
    return answer.served ? { rows: answer.rows, totalGroups: answer.totalGroups } : undefined;
  }

  /**
   * [order and cut] The window over rows the database already ordered and cut
   * to `offset + limit` groups: only the `offset` is left to skip, and the
   * rows keep the database's order. The group count is the statement's.
   */
  private windowServedCut(query: AnalyticsQuery, rows: Record<string, unknown>[], totalGroups: number): Record<string, unknown>[] {
    const groupCount = groupCountRequestOf(query);
    if (groupCount) groupCount.outcome = { groupCount: totalGroups };
    return applyWindow(rows, query.limit, query.offset);
  }

  /**
   * [#21316] Apply the query's `order`, then its `offset` and `limit`, to the
   * aggregated answer — the statement {@link generateSql} echoes, and the
   * clauses `NativeSQLStrategy` compiles from the same three keys.
   *
   * `engine.aggregate`'s query has no ordering or window grammar
   * (`EngineAggregateOptions` declares neither), and where the engine does
   * not order and cut the groups itself ({@link readOrderCut}: no `limit`, or
   * a read it declines) it returns every group in its own arrival order and
   * the face is where these keys are applied. Before this, the face dropped all three: every date-bucketed
   * query — which the native face declines, so it lands here — answered every
   * bucket unordered while its echoed `sql` and `/analytics/sql` rendered
   * `ORDER BY … LIMIT …`.
   *
   * It runs on the remapped rows, keyed by the member spellings the caller
   * selected, so an `order` key names a column exactly as the analytics door's
   * order-key rule (`order-key-door.ts`, #21267) admitted it. `order` is read
   * verbatim, in its own key order, and no implicit ordering is added: a bare
   * `limit` slices the engine's order, as `LIMIT` without `ORDER BY` does.
   *
   * The comparison is the package's one row comparator, `applyOrdering`, which
   * the dataset door's post-pass applies to every grid it assembles; the window
   * is the same door's `applyWindow`. Where the native face answers the same
   * query, its `ORDER BY` follows the driver's collation, while `applyOrdering`
   * keeps NULL and `''` last in both directions, compares numeric text as
   * numbers and other text with `localeCompare`. [#25907] The native face
   * states the same NULL placement, `NULLS LAST` on SQLite and PostgreSQL
   * (`orderClauseSql`), and answers an empty `sum` group's `0` in the
   * statement; on MySQL and an unnamed dialect its NULL placement is the
   * driver's. The two faces therefore agree on numbers, on NULL where the
   * dialect is named SQLite or PostgreSQL, and on text of single-case ASCII
   * letters, and can differ on an `''`, numeric text, mixed case or
   * punctuation. (A date bucket key is minted sort-stable, `2026-03`, so it
   * orders chronologically here.)
   */
  private orderAndWindow(query: AnalyticsQuery, rows: Record<string, unknown>[]): Record<string, unknown>[] {
    // [query_dataset totalGroups] The rows in hand are every group: no read
    // here handed `engine.aggregate` an order or a window (a cut the engine
    // served answers through `windowServedCut`), so it answered the whole
    // grid, and the cut is this line's. A caller that asked for the group
    // count (`dataset-group-count.ts`) gets the grid's length before the cut
    // — no read is added for it.
    const groupCount = groupCountRequestOf(query);
    if (groupCount) answerWholeGrid(rows, groupCount);
    return applyWindow(applyOrdering(rows, query.order), query.limit, query.offset);
  }

  /**
   * Render the SQL statement an ObjectQL aggregate query stands for.
   *
   * This path executes through `engine.aggregate()`, not raw SQL, so the string
   * is documentation rather than the literal statement — but it must be an
   * honest account of what the query does, because dataset responses echo it
   * and authors read it to verify their widget options landed (#3588). It
   * therefore renders date bucketing, the WHERE predicate, ordering, and the
   * row window.
   *
   * [#21441] A date bucket renders the expression the driver itself groups by
   * for its dialect, through the `dateBucketSql` hook, so the echo runs there
   * and answers the face's bucket keys. [#21647] That expression is the only
   * thing a bucket is ever printed as. Where there is none, the echo refuses
   * ({@link bucketEchoRefused}), on every driver and every dialect: a non-UTC
   * `timezone` the engine buckets in memory on that zone's calendar (#21630;
   * since #33697 a driver declaring zone-aware bucketing answers the zoned
   * expression for a resolved area/location zone, and it is printed), and a hook that answers nothing at UTC, which is a driver that
   * runs no SQL, a granularity the driver leaves to the engine, or a host that
   * wires no hook (#21595 was SQLite's case of it). No bucket expression is
   * written here.
   *
   * Filter VALUES are rendered as `$n` placeholders and returned in `params`,
   * never inlined: the echoed statement travels to the browser, and a filter
   * comparand can carry tenant data.
   */
  async generateSql(query: AnalyticsQuery, ctx: StrategyContext): Promise<{ sql: string; params: unknown[] }> {
    const cube = ctx.getCube(query.cube!);
    if (!cube) {
      throw new Error(`Cube not found: ${query.cube}`);
    }

    // [#7598, maintainer ruling 2026-08-12] The echo DECLINES a cross-field
    // comparison — 「`/analytics/sql` 的 echo 同样 decline(一致的响亮答案,
    // 不半渲染)」.
    //
    // This renderer describes an execution it does not perform, and there is no
    // honest description of a cross-field comparison available to it. The
    // reference reaches `engine.aggregate` intact and `driver-sql` compiles it
    // into a TOTAL column-to-column predicate — several repetitions of both
    // column expressions, so the answer matches the memory evaluator across
    // NULLs. What this file's `buildFilterClauseSql` can render is `amount >
    // $1` with the reference OBJECT in `params`: not a simplification of that
    // predicate but a different one, comparing a column against a value no row
    // can hold. Rendering it would hand a debugger SQL that reproduces NONE of
    // the rows the query returned — the #3601 / #3602 / #3650 failure this
    // whole render block exists to prevent, in its worst direction.
    //
    // Note what this does NOT affect: `execute()` calls `generateSql` inside a
    // `try`/`catch` precisely because the echo is a debugging aid that must
    // never fail a query that already ran, so `/analytics/query` still serves
    // these queries and returns rows — the response simply carries no `sql`
    // string. Only the dry-run face (`/analytics/sql`) refuses, which is the
    // "one consistent, loud answer" the ruling asked for.
    //
    // The READ SCOPE half needs no arm of its own: `compileScopedFilterToSql`
    // below still refuses a reference in its own fail-closed envelope
    // (`READ_SCOPE_COMPILE_FAILED` / 500, #5367 ruling kept verbatim by Q2 = A),
    // and that refusal is now reached from HERE rather than from
    // `NativeSQLStrategy.applyReadScope` — see `read-scope-sql.ts`'s header.
    const crossField = findCrossFieldComparand(this.loweredWhere(query));
    if (crossField) {
      throw invalidFilterError(
        `[analytics] cannot render display SQL for the field reference ` +
        `{ "$field": "${crossField.ref}" } under "${crossField.op}" on "${crossField.field}". ` +
        `The query itself is SERVED — \`NativeSQLStrategy.canHandle\` declines a cross-field ` +
        `comparison so it routes to the ObjectQL engine path, where driver-sql compiles it into a ` +
        `column-to-column predicate written TOTAL across NULLs and enforces the cross-field rules ` +
        `(declared same-table columns only, never the tenant-isolation column, one comparison class) ` +
        `with metadata it owns, so those rules are enforced in one place, next to the metadata they ` +
        `read. This renderer has no faithful rendering of that ` +
        `predicate: what it can emit is a comparison against the reference object as a bound VALUE, ` +
        `which reproduces none of the rows the query returns. Refusing rather than half-rendering — ` +
        `an echo that contradicts execution is worse than no echo, so the echo renders every ` +
        `predicate the query runs with, or refuses. Run the ` +
        `query itself (/analytics/query) to get its rows.`,
      );
    }

    const selectParts: string[] = [];
    const groupByParts: string[] = [];
    const params: unknown[] = [];

    // Date-bucketed dimensions render as a bucket expression, so a `month`
    // trend does not read as if it grouped by the raw column — see `dimExpr`
    // below for which expression. [#28841] Every granularity of each
    // dimension, as the query's key builders read them; the door below
    // refuses a dimension asked at two, so each rendered one has one.
    const gransByDim = granularitiesByDimension(query);
    const tableName = this.extractObjectName(cube);
    // #3654 — plan cross-object dims (throws for out-of-envelope, so
    // `/analytics/sql` and `execute()` accept/reject the SAME set). An in-envelope
    // cross-object dim renders as a LEFT JOIN — its logical shape; `execute()`
    // serves it via FK-expand.
    // EVERY member the filter touches, including ones nested in an `$or` —
    // the envelope check rejects cross-object filters, so a member it cannot
    // see is a filter it cannot reject. [#10759] The same
    // {@link filterMemberView} `execute()` is judged on, as one expression
    // rather than two copies: "the preview accepts/rejects the same set" is an
    // invariant between two call sites, and two copies of a view can drift
    // apart while each stays individually correct — which is how they drifted.
    // The same respelling of a cross-object `where` leaf `execute()` makes, so
    // both faces judge one member view.
    const served = this.servedWhere(cube, query, ctx);
    const servedScope = this.servedScope(cube, query, ctx);
    const plan = this.crossObjectPlanOf(cube, query, served, servedScope.filter, ctx);
    // Read once, reused below for both the per-measure conditional aggregate
    // (#10413 phase 2) and the dataset-scope WHERE conjunct (#10413 phase 1) —
    // the same channel `execute()` reads it from, so the echo cannot drift
    // from what actually ran.
    const datasetScope = (ctx as DatasetScopedStrategyContext).getDatasetScope?.(query.cube!);
    // [ADR-0053 D-D1, amended — #5930 steps 3 and 4] The same column-type
    // reader `execute()` hands the `where` door's shared lowering, so the echo
    // prints the lowered bound the engine receives — a bare-day `$lte` on a
    // `datetime` member reads `< next-day` here because that is what runs, in
    // the `where`, the scopes and the `dateRange` windows alike.
    const echoLowering = declaredDatetimeLowering(
      ctx,
      (member) => this.resolveStorageTarget(cube, member, this.extractObjectName(cube), relationshipReferenceOf(ctx)),
      'as-written',
      queryDayZone(query, ctx),
    );
    const crossByDim = new Map((plan?.crossDims ?? []).map((cd) => [cd.outputName, cd]));
    // The time-dimension windows, read here and rendered below (see the
    // read-scope note). [#28852] Read before the door below, as `execute()`
    // reads them before its own call, so a selection carrying both an
    // unrecognised `dateRange` and one column asked twice is refused about
    // the `dateRange` on both faces.
    const echoDateColumn = declaredDateColumn(
      ctx,
      (member) => this.resolveStorageTarget(cube, member, this.extractObjectName(cube), relationshipReferenceOf(ctx)),
    );
    const windows = this.dateRangeBounds(cube, query, echoDateColumn);
    // [#28841] The query's refusal for one column asked twice, on the keys
    // `execute()` would hand the engine (its cross-object path's when `plan`
    // routes it there), before any bucket renders: the echo used to print one
    // bucket for two granularities, and both columns for a column raw beside
    // its bucket, for a statement the query refuses.
    const echoGroupBy = plan ? crossObjectGroupKeys(query, cube, crossByDim).groupBy : aggregateGroupKeys(query, cube);
    assertDatasetGroupColumnsDistinct(tableName, echoGroupBy, query, (m) => this.resolveFieldName(cube, m, 'dimension'));
    // [#28977] …then, on the same keys, the engine's refusal of a date bucket
    // over a field declared neither a date nor a datetime, which `query()`
    // answers after the column refusal above (#28798). The echo used to print
    // `strftime('%Y-%m', region)` for it, or, at a non-UTC zone, a 501 saying
    // the query is served. A host that names no declared type is not judged,
    // as the engine judges no undeclared field.
    const declaredType = (ctx as DatasetScopedStrategyContext).declaredFieldType;
    // [#29304] A key of any form over a virtual (`formula`) field first, as
    // the engine judges it first: the echo printed `GROUP BY calc` for a
    // column no table stores.
    assertDatasetGroupTargetsStored(tableName, echoGroupBy, (field) => declaredType?.call(ctx, tableName, field));
    assertDatasetDateBucketsTemporal(tableName, echoGroupBy, (field) => declaredType?.call(ctx, tableName, field));
    // [#29304] …then a cross-object dimension over a virtual attribute, as
    // `executeCrossObject` judges it after its base aggregate.
    assertCrossObjectAttrsStored(plan, ctx);
    const joinClauses: string[] = [];
    // [#21441] The bucket expression the driver itself groups by for its
    // dialect, read from the `dateBucketSql` hook: `strftime('%Y-%m', …)` on
    // SQLite, `to_char(…, 'YYYY-MM')` on PostgreSQL, whose argument is
    // `(col)::timestamptz AT TIME ZONE 'UTC'` for a `datetime` and, since
    // #21485, `(col)::date::timestamp` for a `date`. The echo then runs there
    // and answers the face's bucket keys. It used to print
    // `date_trunc('<granularity>', col)` on every dialect, calling that the
    // driver's own bucketing: no driver buckets with it, SQLite refuses it
    // (`no such function`), and PostgreSQL answers a timestamp where the face
    // answers `2026-01`.
    //
    // [#33697] The zone is read as the engine reads it (`echoBucketZone`,
    // ADR-0053 Phase 2 D2 as amended): a UTC or unset `timezone`, or a name
    // the runtime resolves to `UTC` (`Etc/UTC`, `GMT`), asks the hook for the
    // UTC bucket. [#21630] A zone that resolves to an IANA area/location name
    // asks the hook WITH the resolved name: a driver declaring
    // `supports.zonedDateBucketing` answers the zoned expression the database
    // groups by, and every other driver answers nothing, because the engine
    // buckets that zone in memory there — so the echo refuses, naming the
    // zone. A zone that resolves to no area/location name is bucketed in
    // memory on every driver, and the echo refuses it before the hook is asked
    // ({@link bucketEchoRefused}).
    //
    // [#21647] Where the hook answers nothing at UTC, the echo refuses too, on
    // every dialect. That is the engine's other in-memory condition, read off
    // the driver rather than restated here: every `driver-sql` dialect answers
    // `null` exactly where its `supports.queryDateGranularity` is false (both
    // read `dateGranularityCapabilities`), which is where the engine buckets in
    // memory. A driver that runs no SQL has no hook to answer: `driver-memory`
    // advertises no granularity, so the engine buckets in memory, and
    // `driver-mongodb` buckets in its own pipeline, which no SQL stands for
    // either. The engine's predicate itself is not reachable from here.
    //
    // Two cells print the driver's expression while the engine buckets in
    // memory, because the hook answers there and the expression, run on that
    // dialect, answers the face's keys: a measure carrying its own `filter`
    // (the engine aggregates every such query in memory, #10576), and
    // `driver-turso`'s remote face (it advertises no granularity, and inherits
    // the SQLite expression, which libSQL runs).
    const zone = query.timezone;
    const bucketZone = echoBucketZone(zone);
    const hook = (ctx as DatasetScopedStrategyContext).dateBucketSql;
    const driverBucketSql = (col: string, granularity: string): string | undefined => {
      const answered = bucketZone.kind === 'area'
        ? hook?.(tableName, col, granularity, bucketZone.zone)
        : hook?.(tableName, col, granularity);
      return typeof answered === 'string' && answered !== '' ? answered : undefined;
    };
    const dimExpr = (dim: string): string => {
      const cd = crossByDim.get(dim);
      if (cd) {
        joinClauses.push(
          `LEFT JOIN ${echoIdentifier(cd.refObject)} ON ${echoIdentifier(tableName)}.${echoIdentifier(cd.fkField)} = ` +
            `${echoIdentifier(cd.refObject)}."id"`,
        );
        return `${echoIdentifier(cd.refObject)}.${echoIdentifier(cd.attr)}`;
      }
      const col = this.resolveFieldName(cube, dim, 'dimension');
      const gran = gransByDim.get(dim)?.[0];
      if (!gran) return col;
      if (bucketZone.kind === 'memory') throw bucketEchoRefused(dim, gran, { zone: zone! });
      const bucket = driverBucketSql(col, gran);
      if (bucket === undefined) {
        throw bucketZone.kind === 'area' && typeof hook === 'function'
          ? bucketEchoRefused(dim, gran, { zone: zone! })
          : bucketEchoRefused(dim, gran, { dialect: sqlDialectFor(ctx, tableName) });
      }
      return bucket;
    };

    if (query.dimensions) {
      for (const dim of query.dimensions) {
        const expr = dimExpr(dim);
        selectParts.push(`${expr} AS ${echoIdentifier(dim)}`);
        groupByParts.push(expr);
      }
    }
    // A time dimension that is bucketed but not also listed in `dimensions`
    // still groups (see `execute`), so it belongs in the rendered GROUP BY too.
    for (const [dim] of gransByDim) {
      if (query.dimensions?.includes(dim)) continue;
      const expr = dimExpr(dim);
      selectParts.push(`${expr} AS ${echoIdentifier(dim)}`);
      groupByParts.push(expr);
    }
    // [#10413 phase 2] A measure carrying its own `filter` renders as a
    // conditional aggregate — `execute()` really lowers it into the
    // aggregation's own `filter` field now (#10576), and an echo that shows
    // the UNCONDITIONAL form would understate what actually ran, the same
    // #3601/#3602/#3650 lie in the direction of narrowing that never shows.
    if (query.measures) {
      for (const m of query.measures) {
        const { field, method } = this.resolveMeasureAggregation(cube, m);
        const measureFilter = measureFilterToCompile(query, datasetScope, m, cube.name);
        const predicate = measureFilter
          ? this.renderFilterNodeSql(normalizeAnalyticsFilterTree({ where: measureFilter }, echoLowering), cube, params, ctx)
          : null;
        const aggSql = predicate
          ? this.conditionalAggregateSql(method, field, predicate)
          : method === 'count'
            ? 'COUNT(*)'
            : method === 'count_distinct'
              ? `COUNT(DISTINCT ${field})`
              : `${method.toUpperCase()}(${field})`;
        selectParts.push(`${aggSql} AS ${echoIdentifier(m)}`);
      }
    }

    // ADR-0021 D-C (#3602) — render the READ SCOPE too, not just the caller's
    // own filters (#3652 added those). Without it this string still reads as an
    // unscoped table scan while the real aggregate is scoped (#3601), so anyone
    // debugging a "why is this row missing" gets SQL that cannot reproduce the
    // result. Nothing leaks — the string is never executed, and scope VALUES
    // stay in `params`, which `execute()`'s echo discards — but a rendering
    // that contradicts execution is worse than no rendering.
    //
    // The cross-object guard runs here for the same reason: this must not
    // render SQL for a query `execute()` would reject outright (#3654).
    //
    // Faithfulness cuts both ways: the time-dimension WINDOWS render too, from
    // the same `dateRangeBounds` lowering `execute()` sends to the engine
    // (#3650). This comment used to explain why a BETWEEN was deliberately
    // absent — because `execute()` dropped the window and rendering one would
    // have invented a predicate. Now that it applies the window, omitting it
    // here would be the lie in the other direction.
    // (The cross-object envelope was already enforced by `planCrossObject` above,
    // so `/analytics/sql` rejects the same out-of-envelope set `execute()` does.)

    const whereParts: string[] = [];
    // A cross-object leaf `execute()` serves through the engine's related read
    // has no statement here that reproduces it: refused, as the authored
    // nested-relation form is below, in words that name the dotted member.
    if (served.lowering.served.length > 0) throw crossObjectEchoRefused(served.lowering.served[0]);
    if (servedScope.served.length > 0) throw crossObjectEchoRefused(servedScope.served[0]);
    // Recursive, so the echoed statement carries the same disjunctions the
    // engine filter does — the echo exists to REPRODUCE execution, and an
    // `$or` rendered as a conjunction (or dropped) is exactly the lie this
    // block's comment above warns about, in the other direction.
    const filterClause = this.renderFilterNodeSql(
      normalizeAnalyticsFilterTree(query, echoLowering),
      cube,
      params,
      ctx,
    );
    if (filterClause) whereParts.push(filterClause);
    // [#10413] The dataset's own scope renders too, for the reason the read
    // scope does further down: `execute()` really applies this predicate now, and
    // an echo that OMITS an applied predicate is the same lie as one that invents
    // a predicate (#3601 / #3602 / #3650). Read from `datasetScope` above — the
    // same lowering `execute()` uses, so the two cannot drift.
    if (datasetScope?.filter) {
      const scopeSql = this.renderFilterNodeSql(
        normalizeAnalyticsFilterTree({ where: datasetScope.filter }, echoLowering),
        cube,
        params,
        ctx,
      );
      if (scopeSql) whereParts.push(scopeSql);
    }
    // Bounds bind as `$n` placeholders like every other comparand: this string
    // travels to the browser, and a window can carry tenant-derived dates.
    //
    // [ADR-0053 D-D1 item 8, amended — #5930 step 4] Each window renders as the
    // `{ $gte, $lte }` pair `execute()` hands the engine, lowered by
    // {@link normalizeDateRangeWindow} with the echo's reader and rendered by
    // the same `renderFilterNodeSql` as the `where`. So a bare-day end on a
    // `datetime` column renders half-open (`< day+1`), and on the last
    // supported day as `IS NOT NULL` beside the start, because that is what
    // the engine's seam runs for it (#3777, #20600); a `date` column renders
    // the inclusive `<=` the engine runs there. This echo kept its own
    // type-blind copy of the rule, which rendered `< day+1` on every column,
    // until #5930 step 4.
    for (const { member, bounds } of windows) {
      const windowSql = this.renderFilterNodeSql(normalizeDateRangeWindow(member, bounds, echoLowering), cube, params, ctx);
      if (windowSql) whereParts.push(windowSql);
    }
    // Read scope last, so it reads as the outermost constraint. Compiled by the
    // same fail-closed compiler `NativeSQLStrategy` uses — it throws rather than
    // drop a predicate, which is the correct posture even for a display string:
    // silently omitting the scope is exactly the misleading output being fixed.
    const scope = ctx.getReadScope?.(tableName);
    if (scope != null) {
      // [#14079] The same declared-type rule `NativeSQLStrategy.applyReadScope`
      // hands the compiler, so the echo prints the constant the executed
      // statement runs for a text operator over a numeric or boolean column.
      // [#15684] …and the same dialect, so the echoed scope prints the
      // construct the executed one runs — `GLOB` on SQLite, where a plain
      // `LIKE` folds ASCII case and admits rows the policy excludes.
      // [#20075] …and the request context `execute()` forwards to the engine,
      // so the echo prints the value the engine resolves a scope placeholder
      // to, and refuses one it cannot resolve, as `execute()` does.
      // [#20445] …and the same declared value shape, so the echoed scope
      // prints the `$empty` arm the executed native statement runs.
      // [#36190] …and the same storing driver's JSON-column class, so the
      // echo refuses the media-column comparison the executed one refuses.
      // [#21505] …and the same temporal coercion pair, so the echo prints
      // the storage-form comparand and column the executed statement binds.
      // [ADR-0155 D2, Q2 as ruled] …and the object and the refusal sink, so a
      // scope carrying the share-grant leaf prints the subquery the executed
      // statement runs (the native statement compiles it; the engine's driver
      // compiles the same subquery), and refuses a leaf neither runs.
      const { sql: scopeSql, params: scopeParams } = compileScopedFilterToSql(scope, tableName, {
        object: tableName,
        fixedReadLeafRefusal: (ctx as DatasetScopedStrategyContext).fixedReadLeafRefusal,
        nonTextColumn: nonTextColumnResolver(ctx, tableName),
        dialect: sqlDialectFor(ctx, tableName),
        context: ctx.context,
        declaredValueShape: declaredValueShapeResolver(ctx, tableName),
        jsonColumnFieldClass: readScopeJsonColumnClassResolver(ctx, tableName),
        coerceTemporalFilterValue: ctx.coerceTemporalFilterValue
          ? (field, value) => ctx.coerceTemporalFilterValue!(tableName, field, value)
          : undefined,
        coerceTemporalFilterColumn: ctx.coerceTemporalFilterColumn
          ? (field, columnSql) => ctx.coerceTemporalFilterColumn!(tableName, field, columnSql)
          : undefined,
      });
      // [#13926] The same door guard `execute()` trusts (`withReadScope`,
      // #13640), at the ECHO's own merge — so one read scope gets ONE verdict
      // on this strategy, whichever face the caller asked for. Without it the
      // echo COMPILED the `$not`-over-`$in: []` family into a predicate that
      // admits every row (`NOT (owner IS NOT NULL AND 1 = 0)`) while
      // `execute()` refused the same scope — measured end-to-end in
      // `read-scope-vacancy-three-faces.test.ts`. AFTER the compiler on
      // purpose: the shapes the compiler already refuses (`$nin: []` at any
      // depth, the bare array) keep their #13571 messages, so each door stays
      // distinguishable in the operator's log, and the guard closes exactly
      // the shapes that compile-but-vacate.
      assertReadScopeCannotVacate(scope, tableName);
      if (scopeSql) {
        let i = 0;
        // `compileScopedFilterToSql` emits `?`; renumber into this builder's $N.
        const rendered = scopeSql.replace(/\?/g, () => {
          params.push(scopeParams[i++]);
          return `$${params.length}`;
        });
        whereParts.push(`(${rendered})`);
      }
    }

    // [#31626] On SQL Server a lone limit is the `TOP (n)` after `SELECT` that
    // driver-sql's find path runs (`windowTopSql`, below with the rest).
    const dialect = sqlDialectFor(ctx, tableName);
    // [ADR-0170 D3] …and MySQL's plan hint, which that driver states too.
    let sql = `SELECT ${fixedReadLeafPlanHintSql(dialect, [scope])}${windowTopSql(query.limit, query.offset, dialect)}${selectParts.join(', ')} FROM ${echoIdentifier(tableName)}`;
    if (joinClauses.length > 0) sql += ' ' + joinClauses.join(' ');
    if (whereParts.length > 0) {
      sql += ` WHERE ${whereParts.join(' AND ')}`;
    }
    if (groupByParts.length > 0) {
      sql += ` GROUP BY ${groupByParts.join(', ')}`;
    }
    // [#21365] The window renders through the native face's own
    // `windowClauseSql`, for the dialect of the driver the engine aggregate
    // runs on — the same `sqlDialect` read the read scope above makes. An
    // offset with no limit then carries that dialect's no-limit spelling
    // (`LIMIT -1 OFFSET n` on SQLite, whose grammar has no bare `OFFSET`), so
    // the echoed `sql` and `/analytics/sql` print a window the dialect runs.
    // [#25907] The order renders through its `orderClauseSql`, so the echo
    // states the NULL placement this face applies (`applyOrdering`: last, in
    // both directions) where the dialect has a spelling for it. [#31626] On
    // SQL Server the window is `@objectstack/core`'s `mssqlWindow`, the one
    // driver-sql's find path runs: `ORDER BY (SELECT NULL)` when this echo
    // states no order and an offset applies, then `OFFSET … ROWS FETCH NEXT …
    // ROWS ONLY`; it printed `LIMIT n OFFSET m` before, which SQL Server does
    // not parse.
    const orderSql = orderClauseSql(query.order, dialect);
    sql += orderSql;
    sql += windowClauseSql(query.limit, query.offset, dialect, orderSql !== '');

    // The echo is written in the ANSI `"name"` spelling, but the read-scope
    // fragment above arrives already lowered for the dialect. Lower the whole
    // echo at its exit, with the lowering the native face's statement takes,
    // so on MySQL it prints backtick identifiers throughout rather than a
    // backtick scope inside an ANSI statement; every other dialect gets its
    // text back unchanged. A rendering only: nothing executed changes.
    // [#42237] A refusal here writes the server line the native exit writes,
    // naming the object and the cube.
    const refusalLog = {
      logger: (ctx as DatasetScopedStrategyContext).fixedReadLeafRefusal?.logger,
      subject: `the echo for object "${tableName}" (cube "${query.cube}")`,
    };
    return { sql: lowerIdentifierQuotes(sql, dialect, refusalLog), params };
  }

  // ── Helpers ──────────────────────────────────────────────────────

  /**
   * ADR-0021 D-C (#3597) — AND the object's read scope (tenant + RLS) into the
   * filter handed to `engine.aggregate`.
   *
   * This path used to drop the scope entirely, and the engine could not make up
   * for it: the aggregate bridge passes no `ExecutionContext`, so the security
   * middleware's principal-less fall-open skipped its own RLS injection. Both
   * belts were off at once — an authenticated caller received aggregates
   * computed over EVERY tenant's rows.
   *
   * Composed with `$and`, never by key merge: the query's own filter and the
   * scope can name the SAME field (e.g. a dashboard filtering `organization_id`),
   * and a spread would let caller input silently overwrite the security
   * predicate. `$and` makes that structurally impossible.
   */
  private withReadScope(
    objectName: string,
    filter: Record<string, unknown>,
    ctx: StrategyContext,
    queryTimezone: string | undefined,
  ): Record<string, unknown> | undefined {
    // [#8220, A of #7929] This is the second read-scope MERGE BOUNDARY (the
    // first is plugin-security's CRUD injection), so the provenance mark is
    // stamped here: the scope is `'policy'` — a cross-field refusal from
    // inside it keeps the #7929 redaction — and the strategy-built user filter
    // is `'author'`: every name in it came from the caller's own query
    // (dimensions, measures, `where`, time windows) through this class's own
    // compilation, which is exactly the vouch the mark declares. Unmarked
    // content anywhere else stays withheld downstream, by the mark's declared
    // fail direction.
    const userFilter =
      Object.keys(filter).length > 0 ? markFilterSubtreeProvenance(filter, 'author') : undefined;
    if (typeof ctx.getReadScope !== 'function') return userFilter;
    const scope = ctx.getReadScope(objectName);
    if (scope === undefined || scope === null) return userFilter;
    // [#13640] The mechanical guard between a spec-contract scope PRODUCER and
    // the engine LOWERING. It stands here, at the merge boundary, because this
    // is the last place the scope is still a distinguishable object: one line
    // down it is `$and`-composed with the caller's own filter, and after that
    // no consumer can tell whose half a clause came from. It is also the only
    // place on this route where anything reads the scope at all — `execute()`
    // hands the merged tree straight to `engine.aggregate`, so a scope that
    // lowers to a boolean constant used to reach the driver unexamined and
    // come back with the whole table (measured — `read-scope-sql.ts`'s #13640
    // section carries the table). NativeSQL and the `/analytics/sql` echo get
    // the same disposition from `compileScopedFilterToSql` itself (#13571);
    // this is the same ruling at the door that compiler never sees.
    assertReadScopeCannotVacate(scope, objectName);
    // [#19995] …and the comparand half of the same door. A scope carrying a
    // comparand the engine's shared faces refuse came back as the engine's
    // `INVALID_FILTER` / 400 — a 4xx the HTTP doors relay verbatim, naming the
    // policy's field and comparand, where NativeSQL and the echo refuse the
    // same scope in the withheld `READ_SCOPE_COMPILE_FAILED` / 500 (#5367).
    // Judged on the scope ALONE, for the attribution reason above; the
    // caller's own `where` keeps reaching the engine's doors and its 400.
    // [ADR-0139 D6] With the engine's `ReadableIds` leaf admitted: this merge
    // hands the scope to `engine.aggregate`, whose executor boundary composes
    // the leaf from the security service exactly as a find does. The option
    // is this merge's and the engine's; `compileScopedFilterToSql` keeps
    // refusing the leaf, and the caller's own `where` never carries one.
    // [ADR-0155 D4, Q2 as ruled] …and the fixed-read leaf brands admitted
    // too: the engine's seam passes such a leaf through to a driver that
    // declares it, or refuses it in D4's envelope. A leaf out of position or
    // in its write form is refused here, in that envelope, before the engine.
    assertReadScopeComparandsRunnable(scope, objectName, {
      admitReadableIds: true,
      admitFixedReadLeaves: READ_SCOPE_FIXED_READ_LEAF_BRANDS,
      fixedReadLeafRefusal: (ctx as DatasetScopedStrategyContext).fixedReadLeafRefusal,
      object: objectName,
    });
    // [#19995] …and the placeholder half. The engine resolves `{…}` values on
    // the COMPOSED `where`, so a placeholder in the scope it cannot resolve
    // came back as its `FILTER_TOKEN_*` / 400 with the token relayed. Judged
    // with the engine's own resolver and the context the caller forwards to
    // `executeAggregate` alongside this filter. After the comparand faces
    // because the engine resolves after its lowering doors, so a scope with
    // both defects logs the sentence the engine would have given; the wire
    // envelope is the same either way. Before the mark, like its siblings.
    assertReadScopePlaceholdersResolvable(scope, objectName, ctx.context);
    // [#19995, ruling C] …and everything else the ENGINE's own admission
    // refuses, asked of the engine itself (`IObjectQLEngine.judgeFilter`,
    // through the host's hook) about the scope alone: the doors that read the
    // object's field map, whose walks this package cannot run. Same verb and
    // context as the `executeAggregate` below. Last, so a scope the guards
    // above refuse keeps their sentence; before the mark, like them. A host
    // that cannot answer is not judged, and keeps the guards above.
    assertReadScopeAdmittedByEngine(scope, objectName, ctx.context, ctx as DatasetScopedStrategyContext);
    // [ADR-0053 D-D1 item 14] …and, for a query that names a zone of its own,
    // the scope's days read in the CONTEXT's zone here: the engine reads every
    // bare day of this composed filter in the query's zone.
    const dayBound = this.scopeInContextDay(scope as Record<string, unknown>, objectName, ctx, queryTimezone);
    const scopeFilter = markFilterSubtreeProvenance(dayBound, 'policy');
    if (!userFilter) return scopeFilter;
    return { $and: [userFilter, scopeFilter] };
  }

  /** {@link readScopeInContextDay} for one object's scope in a query of `queryTimezone`, read with the object's declarations. */
  private scopeInContextDay(
    scope: Record<string, unknown>,
    objectName: string,
    ctx: StrategyContext,
    queryTimezone: string | undefined,
  ): Record<string, unknown> {
    const options = { context: ctx.context, declaredValueShape: declaredValueShapeResolver(ctx, objectName) };
    return readScopeInContextDay(scope, objectName, options, queryTimezone);
  }

  /**
   * The query with its `where`'s servable cross-object leaves respelled as the
   * engine's nested-relation condition, and the leaves left dotted with why
   * (`cross-object-where.ts` carries what a respelled leaf means and why each
   * kept leaf is refused). The query itself, unchanged, when no leaf was
   * respelled — so a query with no cross-object `where` compiles as before.
   * Read on the AUTHORED condition (`lowerAnalyticsWhere`), before the shared
   * lowering, so the related object's comparands reach the engine as written,
   * which lowers them against that object's own declarations.
   */
  private servedWhere(
    cube: Cube,
    query: AnalyticsQuery,
    ctx: StrategyContext,
  ): { query: AnalyticsQuery; lowering: CrossObjectWhereLowering } {
    const lowering = lowerCrossObjectWhere(lowerAnalyticsWhere(query), this.crossObjectWhereReader(cube, ctx));
    if (lowering.served.length === 0) return { query, lowering };
    return { query: { ...query, where: lowering.where } as AnalyticsQuery, lowering };
  }

  /**
   * [#33626] The compiled dataset's OWN definition-level `filter`, with its
   * servable cross-object leaves respelled exactly as {@link servedWhere}
   * respells the caller's: the engine then serves each as its nested-relation
   * condition (a read-scoped subquery on a SQL driver). `filter` is the scope
   * as declared when nothing was respelled (or `undefined` when the cube is not
   * a compiled dataset or declares none); a leaf left dotted keeps the
   * dataset-filter refusal in {@link planCrossObject}.
   */
  private servedScope(
    cube: Cube,
    query: AnalyticsQuery,
    ctx: StrategyContext,
  ): { filter: unknown; served: readonly ServedCrossObjectLeaf[] } {
    const declared = (ctx as DatasetScopedStrategyContext).getDatasetScope?.(query.cube!)?.filter;
    if (!declared) return { filter: declared, served: [] };
    const lowering = lowerCrossObjectWhere(lowerAnalyticsWhere({ where: declared }), this.crossObjectWhereReader(cube, ctx));
    if (lowering.served.length === 0) return { filter: declared, served: [] };
    return { filter: lowering.where, served: lowering.served };
  }

  /**
   * {@link planCrossObject} for one query, with what a relationship that holds
   * several records (`multiple: true`) changes ([#46536]). `NativeSQLStrategy`
   * sends every query through one here, so no refusal of such a query may send
   * its author to a native-SQL driver:
   *
   * - a group or a measure beyond it has no one value per row, on any driver;
   * - a filter beyond it is served, but not beside a member only a join can
   *   serve. Then the refusal names both.
   */
  private crossObjectPlanOf(
    cube: Cube,
    query: AnalyticsQuery,
    served: { query: AnalyticsQuery; lowering: CrossObjectWhereLowering },
    scopeFilter: unknown,
    ctx: StrategyContext,
  ): CrossObjectPlan | null {
    const baseObject = this.extractObjectName(cube);
    const referenceOf = relationshipReferenceOf(ctx);
    const shapeOf = (ctx as DatasetScopedStrategyContext).declaredValueShape?.bind(ctx);
    const severalOn = (field: string) => relationshipHoldingSeveral(cube, baseObject, field, referenceOf, shapeOf);
    const holdsSeveral = (hop: ResolvedHop) => `the field "${hop.field}" of "${hop.from}" holds several records (\`multiple: true\`)`;

    const grouped = (m: string) => this.resolveFieldName(cube, m, 'dimension');
    const asked = [
      ...(query.dimensions ?? []).map((m) => ({ param: 'dimensions' as const, member: m, field: grouped(m) })),
      ...(query.timeDimensions ?? []).map(({ dimension: m }) => ({ param: 'timeDimensions' as const, member: m, field: grouped(m) })),
      ...(query.measures ?? []).map((m) => ({ param: 'measures' as const, member: m, field: this.resolveMeasureAggregation(cube, m).field })),
    ];
    for (const { param, member, field } of asked) {
      const hop = severalOn(field);
      if (!hop) continue;
      throw invalidMemberError(
        `[Analytics] Cannot ${param === 'measures' ? 'compute a measure over' : 'group by'} "${field}": ${holdsSeveral(hop)}, ` +
        `so one row has no single value for it. A filter on "${field}" is served: it keeps a row when one of those records matches.`,
        { member, param, cube: cube.name },
      );
    }

    try {
      return this.planCrossObject(
        cube, query, this.filterMemberView(cube, served.query, ctx, scopeFilter), referenceOf, served.lowering.unserved,
      );
    } catch (err) {
      const datasetScope = (ctx as DatasetScopedStrategyContext).getDatasetScope?.(query.cube!);
      const filters = [this.loweredWhere(query), datasetScope?.filter, ...(query.measures ?? []).map((m) => scopedMeasureFilter(datasetScope, m, cube.name))];
      const field = filters.flatMap(filterFieldNames).map((m) => this.resolveFieldName(cube, m, 'any')).find(severalOn);
      const { member, param } = err as { member?: string; param?: AnalyticsRequestKey };
      if (field === undefined || member === undefined) throw err;
      const reader = this.crossObjectWhereReader(cube, ctx);
      const reason = filters.map((where) => lowerCrossObjectWhere(this.loweredWhere({ where } as AnalyticsQuery) as Record<string, unknown> | null, reader).unserved.get(member)?.reason).find(Boolean);
      const condition = reason === 'multi-hop' ? `, which is more than ${CROSS_OBJECT_WHERE_MAX_HOPS} relationships away`
        : reason === 'field-reference' ? ', which compares it with another field'
          : reason === 'join-target' ? ', whose relationship the cube joins onto another object than its field declares'
            : reason !== 'negated' ? ' as it is written'
              : severalOn(member) ? ' under a $not. There, $ne and $nin ask another question: they keep a row when one of those records differs, not when none matches'
                : ' under a $not. Write it with $ne or $nin instead';
      const beside = param === 'measures' ? `the measure "${member}", which is over a field of a related record`
        : param === 'dimensions' ? `the grouping by "${member}", which is more than one relationship away`
          : param === 'timeDimensions' ? `the time dimension "${member}", which is on a related record`
            : `the condition on "${member}"${condition}`;
      throw invalidMemberError(
        `[Analytics] Cannot answer this query with a filter on "${field}": ${holdsSeveral(severalOn(field)!)}, so the filter is ` +
        `answered by reading those records first, on every driver. That way cannot answer ${beside}. Otherwise leave one of the two out.`,
        { member, ...(param ? { param } : {}), cube: cube.name },
      );
    }
  }

  /** What {@link lowerCrossObjectWhere} reads a member through, on this cube. */
  private crossObjectWhereReader(cube: Cube, ctx: StrategyContext): CrossObjectWhereReader {
    const baseObject = this.extractObjectName(cube);
    const referenceOf = relationshipReferenceOf(ctx);
    return {
      cube,
      baseObject,
      referenceOf,
      resolveField: (member) => this.resolveFieldName(cube, member, 'any'),
      isCrossObject: (field) => this.isCrossObjectField(cube, field, baseObject, referenceOf),
    };
  }

  /**
   * Is `field` a resolved cross-object (relationship-traversal) reference?
   *
   * [#20986] Its first hop is resolved by the one resolver
   * ({@link resolvePathHops}): the cube's join, else the relationship field's
   * declared target, else the alias. A field whose DECLARED target is the base
   * object itself — a self-reference, named differently from that object — is
   * still a traversal: its value is another record's id, read through the
   * FK-expand like any other. That holds where a dataset's `include` made it a
   * join of the cube too (#46553: a `tree`, or a `lookup` to its own object).
   * Only the cube's own qualifier (`<cube>.<field>`,
   * which no field declares) and a join the cube declares onto its own object
   * keep reading as base.
   */
  private isCrossObjectField(cube: Cube, field: string, baseObject: string, referenceOf: HopReference | undefined): boolean {
    if (!field.includes('.')) return false;
    const first = field.split('.')[0];
    const [hop] = resolvePathHops(cube, baseObject, [first], referenceOf);
    return hop.object !== baseObject || referenceOf?.(baseObject, first) !== undefined;
  }

  /**
   * The member view {@link planCrossObject} judges a filter by: EVERY member
   * that will end up in the engine's predicate, structure discarded, keyed by
   * RESOLVED field name (#10759), valued by WHERE THE MEMBER CAME FROM
   * (#10861).
   *
   * Both call sites — `execute()` and `generateSql()` — are handed this and
   * nothing else, which is what makes the invariant `planCrossObject` states
   * for itself ("the preview accepts/rejects the same set") structural rather
   * than a coincidence maintained by hand. They used to build the view
   * separately: the echo flattened the tree, `execute()` passed the ENGINE
   * FILTER, and a filter record answers a different question — it is a
   * predicate to evaluate, not an inventory of members. An `$or`, a `$not` or
   * an unmergeable nested `$and` travels in it as one opaque `$and` entry, so
   * the members inside were unreadable from the outside and the envelope check
   * could not reject what it could not see.
   *
   * ## Three producers, one inventory (#10861, commit 399ecad58)
   *
   * The caller's `where` is not the only thing that reaches `engine.aggregate`
   * as a predicate. Since PR #10758 the compiled dataset's own definition-level
   * `filter` is lowered onto `execute()`'s `conjuncts` and rendered by
   * `generateSql()`, so a dataset declaring `filter: { 'account.region': 'West' }`
   * sent `{"$and":[{"account.region":"West"}]}` to an engine that cannot join —
   * measured on both doors, which AGREED in accepting it, so #10759's
   * preview/execution symmetry had nothing to restore. Refusing it is a
   * widening of the refusal set, ruled by the maintainer on 2026-08-22 (Option
   * A, query-time refusal): fold the scope's leaves in HERE, where driver
   * capability is known, rather than in `dataset-compiler.ts`, which cannot see
   * which driver will serve the dataset and would refuse a dataset that is
   * perfectly legal on a native-SQL deployment.
   *
   * [commit 399ecad58] #10413 phase 2 then added a THIRD producer with the same reach and
   * none of the coverage: a compiled measure's own `filter`, lowered onto that
   * measure's `aggregations[].filter` entry (#10576). This view enumerated two
   * origins, so the third was invisible to the envelope check and the arm of
   * `planCrossObject` that inspects `query.measures` reads only each measure's
   * resolved FIELD, never its filter. Measured on the unfixed tree, one fixture,
   * both doors:
   *
   * ```
   * BEFORE  execute()     ACCEPTED -> aggregations: [{field:"*",method:"count",
   *                                   alias:"west_count",
   *                                   filter:{"account.region":"West"}}]
   *                                -> rows [{stage:"won",total_count:3,west_count:0}]
   *                                   (the truthful west_count is 2; total_count
   *                                    is right, so the wrong number arrived in
   *                                    the same response shape as the right one)
   *         generateSql() ACCEPTED -> COUNT(CASE WHEN account.region = $1 THEN 1 END)
   *                                   over a FROM with no join in it at all
   * AFTER   both doors    REFUSED   INVALID_FIELD / 400, engine never reached
   * ```
   *
   * The same maintainer ruling covers it — same hazard, same physical verdict,
   * one more producer — so it folds in HERE for the #10861 reason and not into
   * `dataset-compiler.ts`, which still cannot see which driver will serve the
   * dataset. Only the REQUESTED measures are folded: both doors' aggregation
   * loops read `measureFilterToCompile(…, m, …)` for `m of query.measures` and nothing else,
   * so a filter declared on a measure this query never asks for reaches no
   * engine, and refusing on it would reject a query for a member that was never
   * going to be evaluated.
   *
   * Structure is discarded on purpose — a member is cross-object or it is not,
   * and which branch of a disjunction it sits in cannot make
   * `engine.aggregate` able to join it. PROVENANCE is not discarded, because it
   * decides what the refusal can tell the caller to go fix: `AnalyticsRequestKey`
   * is the analytics REQUEST vocabulary and a dataset's `filter` is not in it,
   * so a scope-borne member must not be reported as `param: 'where'` — see
   * `planCrossObject`. The value slot carries that and nothing else; it never
   * reaches a driver.
   *
   * Insertion order is measure-filter, then dataset-filter, then `where`, and
   * last write wins on a duplicate key. Two things follow, in that order of
   * importance. A member named by the request too keeps the CALLER's provenance,
   * because if it is in the request that is the actionable place to fix it. And
   * every shape refused before commit 399ecad58 keeps the exact message it had:
   * the new origin can only ever win a key no older producer names.
   *
   * Time-dimension WINDOWS are deliberately absent (they live in
   * `dateRangeBounds`, not in `where`). They need no arm here: a cross-object
   * time dimension is refused by `planCrossObject`'s own first loop, over
   * `query.timeDimensions`, and refused as the time dimension the author wrote
   * rather than as the lowered predicate it becomes — which is the better
   * diagnostic and the reason that loop runs first.
   */
  private filterMemberView(
    cube: Cube,
    query: AnalyticsQuery,
    ctx: StrategyContext,
    // [#33626] The dataset `filter` as the engine receives it ({@link servedScope}).
    scopeFilter: unknown,
  ): Record<string, FilterMemberOrigin> {
    // Read from the SAME channel both doors lower the scope from, so the view
    // and the predicate cannot disagree about what the engine will receive.
    // [commit 399ecad58] The whole scope now, not just `.filter` — the per-measure filters
    // travel the identical channel to the identical engine call.
    const datasetScope = (ctx as DatasetScopedStrategyContext).getDatasetScope?.(query.cube!);
    const leaves = (node: ReturnType<typeof normalizeAnalyticsFilterTree>, origin: FilterMemberOrigin) =>
      collectFilterLeaves(node).map(
        (f) => [this.resolveFieldName(cube, f.member, 'any'), origin] as const,
      );
    // [commit 399ecad58] Keyed by measure so the refusal can name the measure to go and
    // edit; `query.measures` is the iteration order both aggregation loops use,
    // so the view covers exactly the filters that will be lowered.
    const measureLeaves = (query.measures ?? []).flatMap((m) => {
      const measureFilter = measureFilterToCompile(query, datasetScope, m, cube.name);
      return measureFilter
        ? leaves(
            normalizeAnalyticsFilterTree({ where: measureFilter }, NO_DATETIME_COLUMNS),
            { kind: 'measure-filter', measure: m },
          )
        : [];
    });
    return Object.fromEntries([
      ...measureLeaves,
      ...(scopeFilter
        ? leaves(normalizeAnalyticsFilterTree({ where: scopeFilter }, NO_DATETIME_COLUMNS), { kind: 'dataset-filter' })
        : []),
      ...leaves(normalizeAnalyticsFilterTree(query, NO_DATETIME_COLUMNS), { kind: 'where' }),
    ]);
  }

  /**
   * Plan how to serve cross-object references on this join-less path (#3654).
   *
   * `engine.aggregate()` cannot join. A cross-object DIMENSION within a
   * supported envelope is served by an FK-expand (`executeCrossObject`): group
   * the base aggregate on the lookup FK, resolve the FK to the related attribute
   * with a SCOPED read, re-bucket in memory. Returns `null` for a base-only
   * query (direct path), a plan for an in-envelope cross-object query.
   *
   * THROWS for anything outside the envelope — a cross-object MEASURE (needs a
   * real join to evaluate), a cross-object `where` leaf {@link servedWhere} could
   * not respell exactly (`unserved`, with its reason), a cross-object leaf in the DATASET's own
   * definition-level `filter` (#10861 — same join it does not have, arriving
   * from the producer PR #10758 added), a cross-object leaf in ONE MEASURE's own
   * `filter` (commit 399ecad58 — the same join again, arriving from the producer #10413
   * phase 2 added), a MULTI-HOP dimension (`a.b.c`), or a non-recombinable
   * measure (`avg`/`count_distinct`, whose sub-bucket values cannot be merged).
   * A loud error beats the silent mis-bucket #3654 kills.
   * `generateSql()` calls this too, so the preview accepts/rejects the same set
   * — and since #10759 both callers derive `filter` from the one
   * {@link filterMemberView}, so that sentence is enforced by construction
   * instead of restated at two call sites.
   *
   * [#5716] All six refusals below are `invalidMemberError` — `INVALID_FIELD` /
   * 400, naming the member — and the four that predate #10861 keep their
   * MESSAGES unchanged (they are good diagnostics, and #5923's tests read
   * them); so does #10861's own, which commit 399ecad58 left untouched beside it. Each is decided by two facts and nothing else: a member that will
   * reach the engine's predicate, and whether that member resolves across a
   * join. Neither is an internal invariant — a cube where the member exists and
   * a driver that could serve it are both perfectly ordinary, which is exactly
   * what the "run this on a native-SQL driver" half of every message says. They
   * are member-level rather than dataset-level (hence not `datasetInvalidError`)
   * because the fix is always to change or drop ONE named member, and because
   * four of them fire on `/analytics/query` where no dataset exists.
   *
   * [#10861, commit 399ecad58] The fifth and sixth are the exceptions that prove the rule
   * and are written to it: they can only fire where a dataset DOES exist, and
   * they are the two refusals here whose member no request key named — so each
   * carries `cube` and no `param`, and says in its own words which document to
   * go and edit, the sixth naming the MEASURE inside it as well. Both stay
   * `INVALID_FIELD` rather than becoming `DATASET_INVALID` because the verdict
   * is the same physical one as their neighbours — this engine cannot join this
   * member — and splitting the code by PROVENANCE would make a caller branch on
   * three wire shapes for one capability limit.
   *
   * Detection is on RESOLVED field names, so a dotted dimension the cube
   * flattens to a real column is treated as base, not cross-object.
   */
  private planCrossObject(
    cube: Cube,
    query: AnalyticsQuery,
    filter: Record<string, FilterMemberOrigin>,
    referenceOf: HopReference | undefined,
    // The caller's cross-object `where` leaves `servedWhere` left dotted, and
    // why: every other one reached `filter` already respelled beneath its
    // relation field, so it is no longer a cross-object member here.
    unserved: ReadonlyMap<string, UnservedCrossObjectLeaf> = new Map(),
  ): CrossObjectPlan | null {
    const baseObject = this.extractObjectName(cube);

    // A date bucket over a related object's field is not supported. Checked
    // FIRST: since #3650 a `dateRange` also lands in `filter`, so a cross-object
    // time dimension would otherwise be reported as a "cross-object filter" —
    // true of the lowered predicate, but not what the author wrote.
    for (const td of query.timeDimensions ?? []) {
      const field = this.resolveFieldName(cube, td.dimension, 'dimension');
      if (this.isCrossObjectField(cube, field, baseObject, referenceOf)) {
        throw invalidMemberError(
          `[Analytics] ObjectQLStrategy cannot bucket a cross-object time dimension ("${field}").`,
          { member: td.dimension, param: 'timeDimensions', cube: cube.name },
        );
      }
    }

    // A cross-object MEASURE can only be evaluated with a real join, and a
    // cross-object `where` leaf reaching here is one `servedWhere` left dotted.
    // [#5716] `member` is the entry AS THE REQUEST SPELLED IT (`revenue`), which
    // is what a caller can act on; `field` is what it RESOLVED to
    // (`account.balance`), which is what the message explains the refusal with.
    // The measure's request spelling used to be dropped here — the map kept only
    // the resolved field — so the envelope had nothing to name.
    const nonDim = [
      ...(query.measures ?? []).map((m) => ({
        where: 'measure', member: m, field: this.resolveMeasureAggregation(cube, m).field,
      })),
      ...Object.entries(filter)
        .filter(([, origin]) => origin.kind === 'where')
        .map(([f]) => ({ where: 'filter', member: f, field: f })),
    ].filter((r) => this.isCrossObjectField(cube, r.field, baseObject, referenceOf));
    if (nonDim.length > 0) {
      const leaf = nonDim[0].where === 'filter' ? unserved.get(nonDim[0].field) : undefined;
      if (leaf) throw unservedCrossObjectFilterRefused(nonDim[0].field, leaf, cube.name);
      throw invalidMemberError(
        `[Analytics] ObjectQLStrategy cannot evaluate a cross-object ${nonDim[0].where} ` +
        `("${nonDim[0].field}") — the engine cannot join in an aggregate. Run this ` +
        `query on a native-SQL driver, or remove the cross-object ${nonDim[0].where}.`,
        {
          member: nonDim[0].member,
          // The two kinds share one throw, so the request key follows the kind
          // rather than being guessed by the reader of the message.
          param: nonDim[0].where === 'measure' ? 'measures' : 'where',
          cube: cube.name,
        },
      );
    }

    // [#10861] The same verdict for a member the CALLER never named: a leaf of
    // the compiled dataset's own definition-level `filter`. Checked after the
    // caller's own members, so a request that names a cross-object member keeps
    // the diagnostic it can act on directly, and so every shape that was
    // refused before this card is refused with the identical message.
    //
    // Same family and same envelope as the arm above — `INVALID_FIELD` / 400 —
    // because it is the same physical verdict about the same member: this
    // engine has no join. A caller should not have to branch on two codes for
    // one capability limit.
    //
    // `param` is deliberately ABSENT rather than `'where'`. `AnalyticsRequestKey`
    // is the analytics REQUEST vocabulary, and `AnalyticsQuerySchema` is strict:
    // there is no `filter` key on a query (its `guidance` sends `filters` to
    // `where`), and the request's `where` may be empty or absent entirely. Both
    // `param: 'where'` and a widened `param: 'filter'` would name a key the
    // caller cannot go and edit — the exact "never suggest a key the schema
    // cannot accept" trap `strict-object.ts` documents. `cube` carries the
    // locator that IS actionable: the dataset whose definition holds the leaf.
    const scopeCross = Object.entries(filter)
      .filter(([field, origin]) =>
        origin.kind === 'dataset-filter' && this.isCrossObjectField(cube, field, baseObject, referenceOf))
      .map(([field]) => field);
    if (scopeCross.length > 0) {
      throw invalidMemberError(
        `[Analytics] ObjectQLStrategy cannot evaluate the cross-object filter ` +
        `("${scopeCross[0]}") that dataset "${cube.name}" declares at its definition ` +
        `level — the engine cannot join in an aggregate, so this predicate matches ` +
        `nothing and the answer would be neither the scoped number nor the unscoped ` +
        `one. Nothing in the request names it: remove the cross-object leaf from the ` +
        `dataset's own \`filter\`, or serve this dataset on a native-SQL driver, ` +
        `where the same definition is valid.`,
        { member: scopeCross[0], cube: cube.name },
      );
    }

    // [commit 399ecad58] The THIRD producer, and the same physical verdict a third time:
    // a leaf of one compiled MEASURE's own `filter`, lowered onto that measure's
    // `aggregations[].filter` entry (#10413 phase 2 / #10576). Checked last, so
    // every shape refused before this card is refused with the message it
    // already had.
    //
    // What it closes, measured on the unfixed tree over one fixture, both doors
    // in one run — the card was code-read, so this was reproduced first:
    //
    // ```
    // BEFORE  execute()     ACCEPTED, engine.aggregate reached once with
    //                       {field:"*",method:"count",alias:"west_count",
    //                        filter:{"account.region":"West"}} and answered
    //                       west_count 0 where the truth is 2 — beside a correct
    //                       total_count 3, so the wrong number came back wearing
    //                       the shape of the right one
    //         generateSql() ACCEPTED, rendering
    //                       COUNT(CASE WHEN account.region = $1 THEN 1 END)
    //                       over a FROM carrying no join whatsoever
    // ```
    //
    // Same family and same envelope as its two neighbours — `INVALID_FIELD` /
    // 400 — because it is the same physical fact about the same member: this
    // engine has no join. It is ALSO the arm that squares this door with a
    // PUBLISHED promise: `content/docs/api/data-api.mdx` documents that a bad
    // field in an `aggregations` entry answers `400 INVALID_FIELD`. The same
    // `aggregations` object kept that promise in the `field` position and broke
    // it in the `filter` position, answering `200` with a silent 0 — which is
    // the exact failure mode that page's own preamble says it exists to rule
    // out.
    //
    // `param` is ABSENT for the #10861 reason, and the reason bites harder here
    // rather than less. `measures` IS a request key and the caller did name the
    // measure — but `member` is the cross-object FIELD, and `member` +
    // `param: 'measures'` would send a reader to look for `account.region`
    // inside `measures`, where it is not and cannot be. What is wrong is the
    // dataset's DECLARATION of that measure, so the message names the measure
    // and `cube` carries the document to open. Widening the envelope with a
    // `measure` field of its own would be a new wire shape for one diagnostic;
    // the message is where a locator with no request key belongs.
    const measureCross = Object.entries(filter).flatMap(([field, origin]) =>
      origin.kind === 'measure-filter' && this.isCrossObjectField(cube, field, baseObject, referenceOf)
        ? [{ field, measure: origin.measure }]
        : [],
    );
    if (measureCross.length > 0) {
      const { field, measure } = measureCross[0];
      throw invalidMemberError(
        `[Analytics] ObjectQLStrategy cannot evaluate the cross-object filter ` +
        `("${field}") that dataset "${cube.name}" declares on its measure ` +
        `"${measure}" — the engine cannot join in an aggregate, so this measure ` +
        `would be counted over a predicate that matches nothing and would answer ` +
        `0 rather than the scoped number. Remove the cross-object leaf from that ` +
        `measure's own \`filter\`, or serve this dataset on a native-SQL driver, ` +
        `where the same definition is valid.`,
        { member: field, cube: cube.name },
      );
    }

    // Collect cross-object DIMENSIONS (single-hop only).
    const crossDims: CrossObjectPlanDim[] = [];
    for (const dim of query.dimensions ?? []) {
      const field = this.resolveFieldName(cube, dim, 'dimension');
      if (!this.isCrossObjectField(cube, field, baseObject, referenceOf)) continue;
      const [alias, ...rest] = field.split('.');
      const attr = rest.join('.');
      if (attr.includes('.')) {
        throw invalidMemberError(
          `[Analytics] ObjectQLStrategy supports only single-hop cross-object ` +
          `dimensions; "${field}" traverses more than one relationship.`,
          { member: dim, param: 'dimensions', cube: cube.name },
        );
      }
      // [#20986] The object the FK-expand reads the attribute from — and whose
      // read scope it applies there — is the hop's object from the one
      // resolver, the object the door admitted and scoped for this query.
      const [hop] = resolvePathHops(cube, baseObject, [alias], referenceOf);
      crossDims.push({ outputName: dim, fkField: alias, attr, refObject: hop.object });
    }

    if (crossDims.length === 0) return null;

    // Every measure must re-combine across the intermediate FK sub-buckets.
    for (const m of query.measures ?? []) {
      const { method } = this.resolveMeasureAggregation(cube, m);
      if (!RECOMBINABLE_METHODS.has(method)) {
        throw invalidMemberError(
          `[Analytics] ObjectQLStrategy cannot group by a cross-object dimension ` +
          `with a "${method}" measure ("${m}") — its value cannot be recombined ` +
          `across the intermediate FK grouping. Use sum/count/min/max, or run on ` +
          `a native-SQL driver.`,
          { member: m, param: 'measures', cube: cube.name },
        );
      }
    }

    return { crossDims };
  }

  /**
   * Serve a cross-object-dimension query by FK-expand (#3654). The pure
   * re-bucketing step lives in `cross-object-rebucket.ts`.
   */
  private async executeCrossObject(
    cube: Cube,
    query: AnalyticsQuery,
    aggregations: Array<{ field: string; method: AggregationFunction; alias: string; filter?: Record<string, unknown> }>,
    filter: Record<string, unknown>,
    plan: CrossObjectPlan,
    ctx: StrategyContext,
  ): Promise<AnalyticsResult> {
    const baseObject = this.extractObjectName(cube);
    const crossByDim = new Map(plan.crossDims.map((cd) => [cd.outputName, cd]));

    // Rewrite group-by: a cross-object dim becomes its base FK column; base and
    // time dims pass through. `baseDimFields` are the group keys carried into
    // the re-bucket verbatim (the FK columns are replaced by resolved attrs).
    const { groupBy, baseDimFields } = crossObjectGroupKeys(query, cube, crossByDim);

    // [#28798] The dataset refusal for a column asked twice, as on the direct path.
    assertDatasetGroupColumnsDistinct(baseObject, groupBy, query, (m) => this.resolveFieldName(cube, m, 'dimension'));

    const measures: MeasureRecombine[] = (query.measures ?? []).map((m) => ({
      alias: m,
      // planCrossObject already asserted every measure is recombinable.
      method: this.resolveMeasureAggregation(cube, m).method as RecombinableMethod,
    }));

    // [relation group join] On a driver that compiles it, one statement: the
    // base aggregate LEFT JOINs each related object's readable rows and
    // groups by the attribute itself — no id list, no bind-parameter ceiling.
    // `null` when the host cannot run it or the engine declined: the
    // FK-expand below serves the dimension as it always has.
    const joined = await this.executeCrossObjectJoined(baseObject, plan, groupBy, baseDimFields, aggregations, filter, query, measures, ctx);
    const merged = joined ?? await this.executeCrossObjectExpanded(baseObject, plan, groupBy, baseDimFields, aggregations, filter, query, measures, ctx);

    // Map resolved group keys back to the caller's dimension names.
    const mappedRows = merged.map((row) => {
      const out: Record<string, unknown> = {};
      // Same projection set as the direct path and `buildFieldMeta`
      // ({@link projectedDimensions}) — a cross-object dimension carries the
      // caller's name already, everything else is remapped from its short name.
      for (const dim of this.projectedDimensions(query)) {
        if (crossByDim.has(dim)) {
          if (dim in row) out[dim] = row[dim];
        } else {
          const field = this.resolveFieldName(cube, dim, 'dimension');
          if (field in row) out[dim] = row[field];
        }
      }
      for (const m of query.measures ?? []) {
        if (m in row) out[m] = row[m];
      }
      return out;
    });

    // [#21316] Ordered and windowed after the re-bucket, which is the step
    // that yields one row per caller group — never before it, where a limit
    // would cut FK groups that merge into a group it keeps.
    return { rows: this.orderAndWindow(query, mappedRows), fields: this.buildFieldMeta(query, cube) };
  }

  /**
   * [relation group join] Serve the cross-object dimensions as ONE aggregate
   * the engine compiles to `LEFT JOIN … GROUP BY` (objectql
   * `relation-group-join.ts`), through
   * {@link DatasetScopedStrategyContext.executeRelationGroupAggregate}.
   *
   * The related read is the FK-expand's own, minus its id list: the related
   * object's read scope ({@link relatedReadScope}, judged and marked exactly
   * as {@link resolveFkAttr} judges it) is the condition the engine's planned
   * read of that object applies beside its own pipeline. Each row comes back
   * with the attribute and a resolved column; a row no readable related
   * record joined buckets as RESTRICTED, exactly as an id the FK-expand's read
   * did not return — the rows go through the same {@link rebucketCrossObject},
   * keyed per row, so the buckets and their measures are the FK-expand's.
   *
   * Throws the engine's refusal (`INVALID_QUERY` / 400) when the read's
   * driver compiles no semi-join (MongoDB, OData, [#33876]): the dimension is
   * served on no path there.
   *
   * `null` — serve by the FK-expand — when the host wired no such hook or the
   * engine declined (a driver that compiles no join: memory, Turso;
   * a read it cannot prove is one statement), and when anything on the way
   * refused with a 4xx: the FK-expand re-derives that refusal, so its order
   * and its envelope stay today's.
   */
  private async executeCrossObjectJoined(
    baseObject: string,
    plan: CrossObjectPlan,
    groupBy: AggregateGroupKey[],
    baseDimFields: string[],
    aggregations: Array<{ field: string; method: AggregationFunction; alias: string; filter?: Record<string, unknown> }>,
    filter: Record<string, unknown>,
    query: AnalyticsQuery,
    measures: MeasureRecombine[],
    ctx: StrategyContext,
  ): Promise<Record<string, unknown>[] | null> {
    const run = (ctx as DatasetScopedStrategyContext).executeRelationGroupAggregate;
    if (typeof run !== 'function') return null;

    // [#29304] A virtual attribute is the FK-expand's to refuse, in the
    // dataset door's words and after its base read's own doors: this path
    // only declines, before the engine is asked.
    try {
      assertCrossObjectAttrsStored(plan, ctx);
    } catch (error) {
      if (isClientRefusal(error)) return null;
      throw error;
    }

    // One relation per FK column, each attribute under its own column.
    const relations: Array<{ field: string; object: string; where?: Record<string, unknown>; attrs: Array<{ attr: string; alias: string }>; resolvedAlias: string }> = [];
    const columnOf = new Map<string, { relation: number; alias: string }>();
    for (const cd of plan.crossDims) {
      let index = relations.findIndex((r) => r.field === cd.fkField);
      if (index === -1) {
        index = relations.length;
        const related = this.relatedReadScope(cd.refObject, ctx);
        // Read under this query's zone by the engine, as the base scope is.
        const where = related === undefined ? undefined : markFilterSubtreeProvenance(
          this.scopeInContextDay(related, cd.refObject, ctx, query.timezone), 'policy',
        );
        relations.push({
          field: cd.fkField,
          object: cd.refObject,
          ...(where !== undefined ? { where } : {}),
          attrs: [],
          resolvedAlias: `__rg${index}_resolved`,
        });
      }
      const relation = relations[index]!;
      let attr = relation.attrs.find((a) => a.attr === cd.attr);
      if (!attr) {
        attr = { attr: cd.attr, alias: `__rg${index}_a${relation.attrs.length}` };
        relation.attrs.push(attr);
      }
      columnOf.set(cd.outputName, { relation: index, alias: attr.alias });
    }

    // The base group keys without the FK columns the joins replace — a FK
    // column a base dimension names itself (`account` beside `account.name`)
    // stays.
    const replaced = new Set(relations.map((r) => r.field).filter((f) => !baseDimFields.includes(f)));
    const joinGroupBy = groupBy.filter((g) => typeof g !== 'string' || !replaced.has(g));

    // A 4xx refusal is not this path's to word: the base query here is not
    // the FK-expand's (its FK columns are gone, so a refusal citing a group
    // key's position names another one), and the related read is judged even
    // over an empty base set, which the FK-expand never reads. The FK-expand
    // re-derives it, so the envelope a client sees, and the dry run it
    // matches, stays today's field for field. A 5xx is the join's own
    // fault and surfaces.
    let answer: Awaited<ReturnType<typeof run>>;
    try {
      answer = await run.call(ctx, baseObject, {
        groupBy: joinGroupBy.length > 0 ? (joinGroupBy as unknown as string[]) : undefined,
        aggregations: aggregations.length > 0 ? aggregations : undefined,
        filter: this.withReadScope(baseObject, filter, ctx, query.timezone),
        timezone: query.timezone,
        context: ctx.context,
      }, relations as readonly RelationGroupAggregateRelation[]);
    } catch (error) {
      if (isClientRefusal(error)) return null;
      throw error;
    }
    // [#33876] The read's driver compiles no semi-join (MongoDB, OData): the
    // engine refused the dimension before reading anything, and no path
    // serves it — thrown here, never answered by the FK-expand.
    if (!answer.joined && answer.refusal !== undefined) throw answer.refusal;
    if (!answer.joined) return null;

    // Each row is one group of the joined statement. Its key for a relation
    // is the row itself when a readable related record joined, and absent
    // (RESTRICTED) when none did — the FK-expand's map, one entry per row.
    const keyOf = (relation: number): string => `__rg${relation}_key`;
    const rows = answer.rows.map((row, i) => {
      const keyed: Record<string, unknown> = { ...row };
      relations.forEach((r, index) => {
        keyed[keyOf(index)] = Number(row[r.resolvedAlias]) === 1 ? i : null;
      });
      return keyed;
    });
    const resolvedDims: CrossObjectDim[] = plan.crossDims.map((cd) => {
      const { relation, alias } = columnOf.get(cd.outputName)!;
      const fkToAttr = new Map<unknown, unknown>();
      rows.forEach((row, i) => {
        if (row[keyOf(relation)] === i) fkToAttr.set(i, row[alias]);
      });
      return { outputName: cd.outputName, fkField: keyOf(relation), fkToAttr, notReached: this.notReachedBucket(cd.refObject, ctx) };
    });
    // [#47765] A row nothing joined is not told apart here: its key may be
    // empty, or its record hidden.
    answerRelatedReach((ctx as DatasetScopedStrategyContext).relatedReach, (dimension) => {
      const column = columnOf.get(dimension);
      return column && rows.every((row) => row[keyOf(column.relation)] !== null);
    });
    return rebucketCrossObject(rows, baseDimFields, resolvedDims, measures);
  }

  /**
   * Serve the cross-object dimensions by FK-expand (#3654): the base aggregate
   * grouped by each FK column, each FK resolved to its attribute by a scoped
   * read of the referenced object ({@link resolveFkAttr}), re-bucketed here.
   */
  private async executeCrossObjectExpanded(
    baseObject: string,
    plan: CrossObjectPlan,
    groupBy: AggregateGroupKey[],
    baseDimFields: string[],
    aggregations: Array<{ field: string; method: AggregationFunction; alias: string; filter?: Record<string, unknown> }>,
    filter: Record<string, unknown>,
    query: AnalyticsQuery,
    measures: MeasureRecombine[],
    ctx: StrategyContext,
  ): Promise<Record<string, unknown>[]> {
    // Base aggregate, grouped by the FK, scoped to the base object. Threads the
    // ExecutionContext for the engine-side second belt too (#3602).
    const baseRows = await ctx.executeAggregate!(baseObject, {
      groupBy: groupBy.length > 0 ? (groupBy as unknown as string[]) : undefined,
      aggregations: aggregations.length > 0 ? aggregations : undefined,
      filter: this.withReadScope(baseObject, filter, ctx, query.timezone),
      timezone: query.timezone,
      context: ctx.context,
    });

    // [#29304] A cross-object dimension over a virtual attribute, whether or
    // not a base row carries a key to resolve. See {@link assertCrossObjectAttrsStored}.
    assertCrossObjectAttrsStored(plan, ctx);

    // Resolve each cross-object dim's FK → attribute, SCOPED to the referenced
    // object: a related record the caller cannot read never yields its
    // attribute, so it buckets as RESTRICTED (no leak; ADR-0021 D-C / #3602).
    const resolvedDims: CrossObjectDim[] = [];
    for (const cd of plan.crossDims) {
      const fkValues = [...new Set(baseRows.map((r) => r[cd.fkField]).filter((v) => v != null))];
      const fkToAttr = await this.resolveFkAttr(cd.refObject, cd.attr, fkValues, ctx);
      resolvedDims.push({ outputName: cd.outputName, fkField: cd.fkField, fkToAttr, notReached: this.notReachedBucket(cd.refObject, ctx) });
    }

    // [#47765] Every key was looked up as the caller, past the read scope and the
    // related object's own middlewares alike, so a key with no record is a record
    // the caller was not given. An empty key hides nothing, but under a read
    // scope it stands in the restricted group, which never says which of the two
    // its rows are, so neither does this.
    answerRelatedReach((ctx as DatasetScopedStrategyContext).relatedReach, (dimension) => {
      const dim = resolvedDims.find((cd) => cd.outputName === dimension);
      return dim && baseRows.every((row) => {
        const key = row[dim.fkField];
        return key == null ? dim.notReached === null : dim.fkToAttr.has(key);
      });
    });

    return rebucketCrossObject(baseRows, baseDimFields, resolvedDims, measures);
  }

  /**
   * Resolve `fkValues` (ids of `refObject`) to their `attr` values, applying the
   * referenced object's OWN read scope (#3654 / #3602). Reuses the aggregate
   * bridge — `group by (id, attr)` is one row per record. Ids the scope hides
   * are simply absent from the map (⇒ RESTRICTED bucket downstream).
   */
  private async resolveFkAttr(
    refObject: string,
    attr: string,
    fkValues: unknown[],
    ctx: StrategyContext,
  ): Promise<Map<unknown, unknown>> {
    const map = new Map<unknown, unknown>();
    if (fkValues.length === 0 || typeof ctx.executeAggregate !== 'function') return map;
    const idFilter: Record<string, unknown> = { id: { $in: fkValues } };
    const scope = this.relatedReadScope(refObject, ctx);
    const filter = scope !== undefined ? { $and: [idFilter, scope] } : idFilter;
    const rows = await ctx.executeAggregate(refObject, {
      // [#28692] `<relation>.id` resolves the FK to the related record's own
      // id: `id` is already the key, and naming it twice is a groupBy the
      // engine refuses (`INVALID_QUERY`).
      groupBy: attr === 'id' ? ['id'] : ['id', attr],
      aggregations: [{ field: 'id', method: 'count', alias: '_c' }],
      filter,
      context: ctx.context,
    });
    for (const r of rows) {
      if (r.id != null) map.set(r.id, r[attr]);
    }
    return keyedAsGiven(fkValues, map);
  }

  /**
   * The group of a row no related record was found for. A caller the referenced
   * object's read scope restricts is told `(restricted)`, whether the record is
   * unreadable or absent; one with no such scope is told the empty value. The
   * native path decides by the same scope (`NativeSQLStrategy.reachedColumn`).
   * With no scope provider wired nobody has said that nothing is hidden, and
   * the engine may still hide records, so the group stays `(restricted)`.
   */
  private notReachedBucket(refObject: string, ctx: StrategyContext): CrossObjectDim['notReached'] {
    if (typeof ctx.getReadScope !== 'function') return RESTRICTED_BUCKET;
    return ctx.getReadScope(refObject) == null ? null : RESTRICTED_BUCKET;
  }

  /**
   * The referenced object's OWN read scope, as the related read of a
   * cross-object dimension applies it — by FK-expand ({@link resolveFkAttr}) or
   * as the engine's planned read of a join ({@link executeCrossObjectJoined}) —
   * judged and marked as policy, or `undefined` when there is none.
   */
  private relatedReadScope(refObject: string, ctx: StrategyContext): Record<string, unknown> | undefined {
    const scope = typeof ctx.getReadScope === 'function' ? ctx.getReadScope(refObject) : null;
    // [#8220] Same boundary family as `withReadScope`: the scope arm is policy.
    // `resolveFkAttr`'s id filter is its own plumbing, not the caller's text —
    // it stays unmarked, which withholds, and that is correct for a filter no
    // author typed.
    // [#13640] The SECOND engine-bound merge on this strategy, and the same
    // door: the referenced object's own scope is `$and`-ed into a filter handed
    // to `executeAggregate` without ever meeting `compileScopedFilterToSql`. A
    // vacating scope here does not widen the aggregate — it widens the FK
    // ATTRIBUTE MAP, so ids the policy hides resolve to their labels instead of
    // landing in the RESTRICTED bucket. Guarded before the mark, so a refused
    // scope is never stamped as vouched-for policy content.
    if (scope != null) assertReadScopeCannotVacate(scope, refObject);
    // [#19995] …and the comparand half, as at `withReadScope`: a comparand the
    // engine refuses would come back as its relayed 400, naming the referenced
    // object's policy. Before the mark, for the same reason as the line above.
    // [ADR-0139 D6] The engine's `ReadableIds` leaf admitted, as at
    // `withReadScope`: this is an engine-bound merge, and the engine composes
    // the leaf at its boundary.
    // [ADR-0155 D4] …and the fixed-read leaf brands, as at `withReadScope`.
    if (scope != null) {
      assertReadScopeComparandsRunnable(scope, refObject, {
        admitReadableIds: true,
        admitFixedReadLeaves: READ_SCOPE_FIXED_READ_LEAF_BRANDS,
        fixedReadLeafRefusal: (ctx as DatasetScopedStrategyContext).fixedReadLeafRefusal,
        object: refObject,
      });
    }
    // [#19995] …and the placeholder half, as at `withReadScope`, with the
    // context forwarded to `executeAggregate` below.
    if (scope != null) assertReadScopePlaceholdersResolvable(scope, refObject, ctx.context);
    // [#19995, ruling C] …and the engine's own admission, as at `withReadScope`.
    if (scope != null) {
      assertReadScopeAdmittedByEngine(scope, refObject, ctx.context, ctx as DatasetScopedStrategyContext);
    }
    if (scope != null) markFilterSubtreeProvenance(scope, 'policy');
    return scope != null ? (scope as Record<string, unknown>) : undefined;
  }

  /**
   * A measure's aggregate, restricted to the rows its own `filter` admits
   * (#10413 phase 2) — the same six functions `generateSql`'s unconditional
   * branch renders, wrapped in a `CASE WHEN`.
   *
   * Spelled `CASE WHEN` rather than SQL-standard `FILTER (WHERE …)`, mirroring
   * `NativeSQLStrategy.CONDITIONAL_AGGREGATE_SQL`: this string is DOCUMENTATION
   * of an execution that really goes through `engine.aggregate`'s per-driver
   * `aggregations[].filter` lowering (#10576), not a statement this class runs
   * itself, so there is no reason to pick a dialect-restricted spelling over
   * the portable one the SQL-executing sibling already settled on.
   *
   * `count` over `*` counts a constant (`COUNT(CASE WHEN p THEN 1 END)`, since
   * `COUNT(CASE WHEN p THEN * END)` is not valid SQL); over a real column it
   * counts that column's non-null values among the admitted rows.
   */
  private conditionalAggregateSql(method: string, col: string, pred: string): string {
    const target = col === '*' ? '1' : col;
    switch (method) {
      case 'count': return `COUNT(CASE WHEN ${pred} THEN ${target} END)`;
      case 'count_distinct': return `COUNT(DISTINCT CASE WHEN ${pred} THEN ${col} END)`;
      case 'sum': return `SUM(CASE WHEN ${pred} THEN ${col} END)`;
      case 'avg': return `AVG(CASE WHEN ${pred} THEN ${col} END)`;
      case 'min': return `MIN(CASE WHEN ${pred} THEN ${col} END)`;
      case 'max': return `MAX(CASE WHEN ${pred} THEN ${col} END)`;
      // Closed vocabulary, same posture as `resolveMeasureAggregation`'s
      // callers: `method` comes only from that function, whose own aggTypes
      // list is exactly these six, so this default is unreachable rather than
      // a silent fallback for a method this table forgot.
      default: return `${method.toUpperCase()}(CASE WHEN ${pred} THEN ${col} END)`;
    }
  }

  /**
   * Render one normalized filter as a display SQL predicate for `generateSql`.
   *
   * Mirrors `NativeSQLStrategy.buildFilterClause`'s operator vocabulary so the
   * two previews read alike, but binds the comparand VERBATIM: the value shown is
   * the one THIS path actually hands the engine (a real boolean, not SQL's 1/0).
   *
   * [#5526] "Verbatim" is now literal. This used to bind through
   * `coerceFilterValueForObjectQL`, which decoded the string a `string[]` leaf
   * carried back into a type — so an echo could show `7` for a filter the author
   * wrote as `'007'`. A leaf carries the author's value at its own type, so the
   * echo needs no conversion at all to stay honest about execution. The LIKE
   * family is still the one exception, for the reason `filter.zod.ts` gives: its
   * comparand is declared a `string`, and what binds is the PATTERN.
   *
   * `null` means "this leaf carries no predicate" — a value-less scalar leaf,
   * which `execute()` and `NativeSQLStrategy` drop too. It does NOT mean "I could
   * not render that operator": #5333 was exactly that conflation, and an
   * unrenderable operator now THROWS (see the exit below).
   */
  private buildFilterClauseSql(
    col: string,
    operator: string,
    values: unknown[] | undefined,
    params: unknown[],
    // [#14079] OPTIONAL, both of them, on purpose. `renderFilterNodeSql` always
    // passes them; the operator-coverage suite reaches this renderer DIRECTLY
    // with the four-argument shape it has always had (its local mirror of the
    // private signature), and a caller that hands no target cannot be asked
    // the declared-type question — it keeps the `LIKE` it always got, the
    // "cannot answer, do not block" posture `nonTextColumnResolver` takes for
    // a context with no hook. Making them required turned that direct call
    // into a `TypeError` on `target.object` (CI `Test Core (4/6)` and the
    // live-dialect job, both red on one root cause).
    target?: { object: string; field: string },
    ctx?: StrategyContext,
  ): string | null {
    if (operator === 'set') return `${col} IS NOT NULL`;
    if (operator === 'notSet') return `${col} IS NULL`;
    // [#20445] `$empty`'s leaf, rendered by the SAME function
    // `NativeSQLStrategy.buildFilterClause` compiles it with, on the same
    // target and hook, so the three SQL compilers of this package print one
    // predicate for it. A caller that hands no target or no context cannot be
    // asked for the declaration and gets the refusal, not a guess.
    //
    // ⚠️ `execute()` hands `{ $empty }` to the ENGINE (`convertFilter`), whose
    // arm is the engine lane's. Until `driver-sql` carries it, the engine
    // refuses the operator (`INVALID_FILTER` / 400) while this echo prints the
    // declared arm — the row set that arm is ruled to return, on a query that
    // is refused rather than answered differently. No face drops it.
    if (operator === 'empty' || operator === 'notEmpty') {
      return whereEmptyLeafSql({
        ctx,
        target,
        column: col,
        empty: operator === 'empty',
        bind: (v) => { params.push(v); return `$${params.length}`; },
      });
    }

    // [#36265] A scalar comparison or text operator on a column the host
    // declares multi-valued or JSON-stored (or a single-value media column the
    // storing driver keeps as JSON) is refused `INVALID_FILTER` / 400, in the
    // words `NativeSQLStrategy.buildFilterClause` refuses it with, before
    // anything binds. The engine refuses the same leaf when the query runs, so
    // an echo that printed `tags IN ($1)` described a statement nothing runs.
    // `contains` / `notContains` and the null predicates above are not refused.
    // Only when the caller handed both a target and a context (see the
    // parameter note above): without them there is no declaration to ask.
    // See `json-column-comparison-refusal.ts`.
    if (target && ctx) refuseWhereJsonColumnComparison({ ctx, target, operator });

    if (!values || values.length === 0) return null;

    // [#43343] The cast `NativeSQLStrategy` compares an integer-stored field
    // with a fraction under, so the printed statement runs on PostgreSQL too.
    const side = target && ctx ? whereIntegerColumnComparison(ctx, target, values) : (sql: string) => sql;

    if (operator === 'in' || operator === 'notIn') {
      const placeholders = values
        .map((v) => { params.push(v); return side(`$${params.length}`); })
        .join(', ');
      return `${side(col)} ${operator === 'in' ? 'IN' : 'NOT IN'} (${placeholders})`;
    }

    // The LIKE family binds its PATTERN, which is text by construction — same
    // reason `NativeSQLStrategy` keeps the un-normalised column reference for
    // these: a prefix/suffix/substring match reads the column as stored.
    const like = LIKE_SQL_OPS[operator];
    if (like) {
      // [#14079] A text operator over a column whose stored value is never
      // text renders the contract's constant — the same test, on the same
      // declared-type hook, as `NativeSQLStrategy.buildFilterClause`, so the
      // echoed statement is the executed one. Before anything binds. Only
      // when the caller handed BOTH a target and a context (see the parameter
      // note above): without them there is no declared type to consult.
      const polarity = textOperatorPolarity(operator);
      if (polarity && target && ctx && nonTextColumnResolver(ctx, target.object)?.(target.field)) {
        return polarity === 'negative' ? SQL_CONST_TRUE : SQL_CONST_FALSE;
      }
      // [#5567] Escaped pattern + an explicit `ESCAPE`, matching what
      // `driver-sql`'s `applyLike` binds for the same operator — so an author
      // who copies this statement out runs the predicate that ran.
      // [#6520] The fold, when the operator carries one, wraps BOTH sides:
      // folding only the comparand compares a folded needle against a raw column
      // and returns just the rows that were already lower-case — a wrong row set
      // that looks like a working predicate.
      // [#15684 / #15780] Both text families print what the DIALECT will run —
      // the case-EXACT four because `LIKE` is case-exact on Postgres alone, and
      // `$icontains` because its fold was `translate()`, which SQLite does not
      // have at all — [#16028] on the `unknown` arm too, which this compiler
      // reaches by its OWN extra door: a caller that hands no target and no
      // context gets `'unknown'` written in below, so the echo's residue arm is
      // not merely inherited from the hook. Asked of the same hook
      // `NativeSQLStrategy` asks, on the
      // same target, so the echo and the executed statement stay one
      // description — the whole reason this render block exists (#5333). An
      // echo that printed a parseable statement while the engine refused the
      // real one is that failure in its loudest form. A caller that handed no
      // target and no context cannot be asked (the four-argument shape the
      // operator-coverage suite drives), and keeps the `LIKE` it always got.
      return textMatchPredicateSql({
        dialect: target && ctx ? sqlDialectFor(ctx, target.object) : 'unknown',
        column: col,
        shape: like.shape,
        value: values[0],
        negate: like.negate === true,
        fold: like.fold === true,
        bind: (v) => { params.push(v); return `$${params.length}`; },
      });
    }

    const op = SCALAR_SQL_OPS[operator];
    if (!op) {
      // [#5333] THROW rather than `return null`. `renderFilterNodeSql` reads a
      // `null` as "this node constrains nothing", so the old exit deleted the
      // predicate from the echoed statement — and a rendering WIDER than
      // execution is the failure this whole render block exists to prevent
      // (#3601 / #3602 / #3650): the author runs it to reproduce a result, gets
      // more rows, and concludes the filter never applied.
      //
      // It can throw because the vocabulary upstream is CLOSED: `fieldLeaves`
      // in `filter-normalizer.ts` is the only producer of leaf nodes, and it
      // refuses an operator outside `MONGO_TO_CUBE_OP` with `INVALID_FILTER` /
      // 400 before a leaf exists. So no caller-authored filter can land here —
      // an arrival means the normalizer's table gained an entry this renderer
      // has no arm for, which is our bug, not the caller's, and the one answer
      // that must never be given for it is a silently wider query. Same call
      // `convertFilter`'s `default:` arm made when it stopped reading an
      // unmapped operator as equality (#4128). Deliberately NOT
      // `invalidFilterError`'s 400 envelope: this is drift between two of our
      // own tables, not a caller-shaped mistake.
      throw new Error(
        `[analytics] ObjectQLStrategy cannot render display SQL for filter operator ` +
        `"${operator}" (on "${col}"). The analytics operator vocabulary is closed — ` +
        `filter-normalizer.ts refuses anything it cannot map — so this means a new ` +
        `operator reached the normalizer without an arm here. Add one rather than ` +
        `dropping the predicate: an echo without it describes a WIDER query than the ` +
        `one that ran, and the echo renders every predicate the query runs with, or refuses.`,
      );
    }
    params.push(values[0]);
    return `${side(col)} ${op} ${side(`$${params.length}`)}`;
  }

  /**
   * Resolve a member ref to a `{ sql, type? }` definition.
   *
   * Mirrors `NativeSQLStrategy.lookupMember` so the two strategies
   * accept the same naming conventions:
   *   1. `<cube>.<field>`           — canonical analytics qualifier.
   *   2. `<lookup>.<field>`         — relation traversal (e.g. `account.industry`).
   *      Tries literal key, then underscore-flattened key, then falls
   *      back to a synthetic dim whose `sql` is the dotted path so the
   *      ObjectQL aggregate engine can traverse it via the lookup field.
   *   3. `<field>`                  — bare column on the cube's table.
   */
  private lookupMember(
    cube: Cube,
    member: string,
    kind: 'dimension' | 'measure',
  ): { sql: string; type?: string } | undefined {
    return lookupCubeMember(cube, member, kind);
  }


  /**
   * [#14079] The (object, field) a filter member binds against — the echo's
   * copy of `NativeSQLStrategy.resolveStorageTarget`, kept beside the
   * `LIKE_SQL_OPS` table for the same reason that table is a copy: this file
   * renders a description of the statement THAT compiler produces, and the
   * declared-type test both apply is keyed by object and field. A dotted
   * `sql` is a relationship path (ADR-0071): every segment but the last is a
   * hop, the last is the column, and the column's object is the one the last
   * hop reaches — [#20986] as {@link resolvePathHops} names it, the same object
   * that compiler joins there.
   */
  private resolveStorageTarget(
    cube: Cube,
    member: string,
    baseObject: string,
    referenceOf: HopReference | undefined,
  ): { object: string; field: string } {
    // [#31842] An undeclared member is the member itself, as in the native
    // twin: a dotted one is a relationship path (and `lookupCubeFilterMember`
    // answers every dotted one), never its tail read as a base column.
    const rawSql = lookupCubeFilterMember(cube, member)?.sql ?? member;
    if (rawSql.includes('.')) {
      const segments = rawSql.split('.');
      const field = segments[segments.length - 1];
      const object = columnObjectOf(cube, baseObject, rawSql, referenceOf);
      return { object, field };
    }
    return { object: baseObject, field: rawSql.replace(/^\$/, '') };
  }

  private resolveFieldName(cube: Cube, member: string, kind: 'dimension' | 'measure' | 'any'): string {
    return resolveCubeFieldName(cube, member, kind);
  }


  private resolveMeasureAggregation(cube: Cube, measureName: string): { field: string; method: AggregationFunction } {
    const direct = this.lookupMember(cube, measureName, 'measure') as
      | { sql: string; type: string }
      | undefined;
    if (direct) {
      // [#21000] The measure's aggregate, or the one refusal both strategies
      // give a type no aggregate lowers ({@link aggregateOfMeasure}).
      //
      // This arm used to refuse exactly the custom-SQL partition —
      // `AggregationMetricType`'s `number` / `string` / `boolean` (commit
      // 017130a09), `INVALID_FIELD` / 400, because the engine aggregate AST
      // cannot carry a raw SQL expression — and let every other type through
      // unchecked ON PURPOSE: an enum-INVALID type (`median`, host drift) is
      // OUR bug, the undeclared-500 tier, and a method allowlist answering 400
      // would have re-blamed the caller for it. The three were retired from
      // the spec (a member's `sql` became a column reference, so they had
      // nothing left to compute), and with them gone the partition had nothing
      // to name. What replaces it keeps BOTH halves of that reasoning: the
      // check is an allowlist of the aggregates, and its refusal is the
      // undeclared-500 tier with the spec's own words — so a retired type is
      // refused with its prescription and a never-declared one with zod's
      // vocabulary, neither re-blamed on the caller, and neither handed to the
      // engine as a method no driver declares (forwarded, `median` reached the
      // host's `executeAggregate` and the SQL echo printed `MEDIAN(amount)`).
      //
      // Sitting HERE — the one resolver both doors call — keeps
      // `/analytics/query` and `/analytics/sql` accepting/rejecting the same
      // set by construction (#10759's invariant).
      return {
        field: direct.sql.replace(/^\$/, ''),
        method: aggregateOfMeasure(cube.name, measureName, direct.type),
      };
    }
    // Accept `${field}_${type}` aliases (e.g. 'amount_sum') for measures whose
    // canonical name is just `${field}` (e.g. measure 'amount' of type 'sum').
    // This matches the convention used by clients that build measure names
    // from (field, function) pairs (e.g. the data-objectstack adapter).
    const fieldName = measureName.includes('.') ? measureName.split('.')[1] : measureName;
    const aggTypes = ['count', 'sum', 'avg', 'min', 'max', 'count_distinct'] as const;
    for (const type of aggTypes) {
      const suffix = `_${type}`;
      if (fieldName.endsWith(suffix)) {
        const baseField = fieldName.slice(0, -suffix.length);
        const candidate = cube.measures[baseField];
        if (candidate && candidate.type === type) {
          // `type` ranges over the six `AggregationFunction` literals and the
          // guard just proved `candidate.type` equal to it (#12776) — no cast.
          return {
            field: candidate.sql.replace(/^\$/, ''),
            method: type,
          };
        }
      }
    }
    return { field: '*', method: 'count' };
  }

  /**
   * AND one more operand onto `filter[field]`, merging operator objects rather
   * than overwriting them. Returns a standalone conjunct when the two cannot
   * share one entry, or `null` when the merge absorbed the operand.
   *
   * Every predicate this strategy contributes goes through here — the caller's
   * `where` and the time-dimension `dateRange` alike. Two operands on one field
   * are the normal case (`{$gte}` from a `where` plus `{$gte,$lte}` from a
   * window on `close_date`), and a plain assignment would keep only the last:
   * that is how a range used to lose a bound.
   *
   * Spreading is sound only while the operands name DIFFERENT operators. Where
   * they collide — two `$gte` bounds on one field, which a window makes routine
   * and which a `where` can already produce on its own through `$and` — the
   * spread keeps whichever came last and WIDENS the query. Same for a bare
   * equality meeting an operator object: neither can absorb the other. Those
   * are handed back for the caller to AND in separately, so the engine
   * intersects them instead of the strategy picking a winner.
   */
  /**
   * Fold a normalized filter node into the engine filter being built.
   *
   * AND-ed LEAVES merge per field through {@link mergeFilterOperand}, exactly
   * as the flat loop this replaced did — so a query without combinators still
   * produces byte-identical engine input. Anything structural (`$or`, `$not`,
   * a nested `$and` that cannot merge) becomes its own conjunct, which the
   * caller ANDs in. The engine speaks these combinators natively
   * (`FilterCondition` declares them and every driver compiles them), so this
   * path hands them over rather than lowering them.
   */
  private applyFilterNode(
    node: NormalizedFilterNode | null,
    cube: Cube,
    filter: Record<string, unknown>,
    conjuncts: Record<string, unknown>[],
  ): void {
    if (!node) return;

    if (node.kind === 'leaf') {
      const fieldName = this.resolveFieldName(cube, node.member, 'any');
      const extra = this.mergeFilterOperand(filter, fieldName, this.convertFilter(node.operator, node.values));
      if (extra) conjuncts.push(extra);
      return;
    }

    if (node.kind === 'relation') {
      // [#20887] Its own conjunct, never merged into the field's entry: an
      // operator beside it on the same field would make one mixed object the
      // engine refuses, where the author wrote two constraints.
      conjuncts.push(this.relationCondition(node));
      return;
    }

    if (node.kind === 'and') {
      for (const child of node.children) this.applyFilterNode(child, cube, filter, conjuncts);
      return;
    }

    const rendered = this.filterNodeToCondition(node, cube);
    if (rendered) conjuncts.push(rendered);
  }

  /**
   * A node as a standalone `FilterCondition` the engine can consume.
   *
   * `null` = no constraint, which is the boolean TRUE — the AND identity but the
   * OR ABSORBER, so a `null` branch makes the whole disjunction unconstrained
   * instead of collapsing it to its surviving branches (#5325). FALSE is handed
   * to the engine as `{$not: {}}`, the spelling `driver-sql`, `formula` and
   * `driver-memory`'s query path all already pin as the zero-row filter (#5134) —
   * this strategy invents no second one.
   */
  private filterNodeToCondition(
    node: NormalizedFilterNode | null,
    cube: Cube,
  ): Record<string, unknown> | null {
    if (!node) return null;

    if (node.kind === 'const') {
      return node.value ? null : { $not: {} };
    }

    if (node.kind === 'relation') return this.relationCondition(node);

    if (node.kind === 'not') {
      const inner = this.filterNodeToCondition(node.child, cube);
      // `NOT TRUE ≡ FALSE` — a negation of nothing is the zero-row filter, not
      // the absence of a filter (which is what let `{$not: {}}` chart every row).
      return inner ? { $not: inner } : { $not: {} };
    }

    if (node.kind === 'or') {
      const branches = node.children.map((child) => this.filterNodeToCondition(child, cube));
      // One TRUE disjunct absorbs the disjunction.
      if (branches.some((c) => c === null)) return null;
      const kept = branches.filter((c): c is Record<string, unknown> => !!c);
      return kept.length > 0 ? { $or: kept } : null;
    }

    // `leaf` and `and` share the merge path so one field carrying several
    // operators composes here the same way it does at the top level.
    const filter: Record<string, unknown> = {};
    const conjuncts: Record<string, unknown>[] = [];
    this.applyFilterNode(node, cube, filter, conjuncts);
    if (conjuncts.length > 0) {
      filter.$and = [...(Array.isArray(filter.$and) ? filter.$and : []), ...conjuncts];
    }
    return Object.keys(filter).length > 0 ? filter : null;
  }

  /**
   * [#20887] A nested-relation condition as the engine reads it — the author's
   * `{ owner: { region: 'NA' } }`, beneath the relation field it was written
   * under. The engine answers it (#20802's ruling, lowered at the #5930 seam):
   * in `where` it reads the related object AS THE CALLER — the context this
   * strategy forwards with the aggregate — with the related object's row scope
   * and field permissions, and matches the relation against the ids, refusing
   * past its cap; at an aggregation's own `filter` it refuses the form. This
   * strategy judges none of that: one rule, the engine's.
   *
   * The key is the field of the queried object the author named, not a cube
   * member resolved through `resolveFieldName`: the form names "a relation field
   * on the queried object" (the ruling's words), and the engine judges it
   * against that object's declared fields.
   */
  private relationCondition(node: Extract<NormalizedFilterNode, { kind: 'relation' }>): Record<string, unknown> {
    return { [node.member]: node.condition };
  }

  /**
   * Render a normalized filter node as the display SQL `/analytics/sql`
   * echoes. Values still bind as `$n` placeholders — the echo travels to the
   * browser, so a comparand is never inlined.
   *
   * The boolean identities render too (#5325). This string exists to REPRODUCE
   * execution: a `{$not: {}}` filter that runs as zero rows but echoes SQL with
   * no `WHERE` hands whoever is debugging "why is this chart empty" a statement
   * that returns the whole table. Same reason the absorbed `$or` branch and the
   * `params` truncation below match {@link NativeSQLStrategy.compileFilterNode}
   * exactly — including the invariant that a `null` return leaves `params`
   * untouched, so no comparand is left with no placeholder to consume it.
   */
  private renderFilterNodeSql(
    node: NormalizedFilterNode | null,
    cube: Cube,
    params: unknown[],
    ctx: StrategyContext,
  ): string | null {
    if (!node) return null;

    if (node.kind === 'const') {
      return node.value ? SQL_CONST_TRUE : SQL_CONST_FALSE;
    }

    if (node.kind === 'relation') {
      // [#20887] The echo DECLINES the nested-relation form, the way it
      // declines a cross-field comparison (#7598's echo ruling: one consistent,
      // loud answer, never a half-rendering). What runs is a read of the
      // related object as the caller, then a match against what that read
      // admits; no statement this renderer can print reproduces that — a
      // JOIN would name rows the caller's read restrictions on the related
      // object never let through. `execute()` swallows the echo's refusal, so the
      // query face still answers; only the dry-run face refuses.
      throw invalidFilterError(
        `[analytics] cannot render display SQL for the nested-relation condition on "${node.member}" ` +
        `({ "${node.member}": { … } }). The query itself is answered by the engine: it reads the ` +
        `related object as the caller, with that object's row scope and field permissions, and ` +
        `keeps the rows whose "${node.member}" is a record that read admits. No ` +
        `statement printed here reproduces that read. Run the query itself (/analytics/query) for ` +
        `its rows.`,
      );
    }

    if (node.kind === 'leaf') {
      return this.buildFilterClauseSql(
        this.resolveFieldName(cube, node.member, 'any'),
        node.operator,
        node.values,
        params,
        // [#14079] The (object, field) this member binds against, resolved the
        // way `NativeSQLStrategy.resolveStorageTarget` resolves it, so the echo
        // asks the declared-type hook the same question the executed statement
        // asked and prints the same constant for a non-text column.
        this.resolveStorageTarget(cube, node.member, this.extractObjectName(cube), relationshipReferenceOf(ctx)),
        ctx,
      );
    }

    if (node.kind === 'not') {
      const inner = this.renderFilterNodeSql(node.child, cube, params, ctx);
      return inner ? `NOT (${inner})` : SQL_CONST_FALSE;
    }

    const paramBase = params.length;
    const parts: string[] = [];
    for (const child of node.children) {
      const clause = this.renderFilterNodeSql(child, cube, params, ctx);
      if (clause === null) {
        if (node.kind !== 'or') continue;
        params.length = paramBase;
        return null;
      }
      parts.push(clause);
    }
    if (parts.length === 0) return null;
    if (parts.length === 1) return parts[0];
    return `(${parts.join(node.kind === 'or' ? ' OR ' : ' AND ')})`;
  }

  private mergeFilterOperand(
    filter: Record<string, unknown>,
    field: string,
    operand: unknown,
  ): Record<string, unknown> | null {
    const existing = filter[field];
    if (existing === undefined) {
      filter[field] = operand;
      return null;
    }
    const mergeable = (v: unknown): v is Record<string, unknown> =>
      !!v && typeof v === 'object' && !Array.isArray(v);
    if (!mergeable(existing) || !mergeable(operand)) return { [field]: operand };
    if (Object.keys(operand).some((op) => op in existing)) return { [field]: operand };
    filter[field] = { ...existing, ...operand };
    return null;
  }

  /**
   * Lower `timeDimensions[].dateRange` into resolved-field bounds (#3650).
   *
   * `dateRange` states a WINDOW on a time dimension; it is a SIBLING of `where`,
   * never folded into it. `normalizeAnalyticsFilters` reads only `where`, so
   * this path used to drop the window on the floor — no error, just every row
   * ever recorded. Nor is that a corner case: `NativeSQLStrategy.canHandle`
   * declines any query carrying a `granularity`, so a date-bucketed trend lands
   * HERE on every driver — and "bucketed trend" is precisely the shape that also
   * carries a range ("last 12 months", "this quarter").
   *
   * An EXPLICIT `[a, b]` window is inclusive on both ends — logically "from day
   * X through day Y". The `$lte` end is left as the bare calendar day on
   * purpose: the shared lowering at the engine's `where` seam owns the
   * calendar-day → instant translation, rewriting a bare-day `$lte` on a
   * `datetime` column into the half-open `< nextDay` (#3777) while a `date`
   * column keeps the plain `<=` (ADR-0053 D-D1, amended, items 7 and 8).
   * `NativeSQLStrategy` runs the same lowering on the same pair because it
   * binds into raw SQL, so one dashboard reads the same on every driver.
   *
   * [#16322] A window this face RESOLVED is a different question and carries
   * its own upper reading — see the string arm below.
   *
   * [#5526] Bounds are forwarded at the type `dateRange` is DECLARED with —
   * `string` (`AnalyticsQuerySchema`'s `timeDimensions[].dateRange: string[]`) —
   * and nothing re-types them. They used to pass through
   * `coerceFilterValueForObjectQL`, whose TSDoc advertised that "an epoch-ms
   * bound recovers as a number"; that was a lenient CONSUMER rescuing a shape the
   * contract does not declare, and the same guess is what read a `'007'` filter
   * comparand as `7` (Prime Directive #12 — the producer or the spec is where an
   * epoch-ms window would have to be declared, not here). An author who wants an
   * instant window writes it as one; a declared `string` binds as a string. No
   * STORAGE coercion happens here either, deliberately: `NativeSQLStrategy` needs
   * `coerceTemporal` because it binds into raw SQL and so has to canonicalise
   * the comparand itself (#2034, then #3912); this path goes through
   * `engine.aggregate()`, where the driver's own CRUD filter coercion applies —
   * the very coercion that already makes a `where` bound on that same column
   * work today.
   *
   * ⛔ This sentence used to end "…had to learn that a SQLite `Field.datetime`
   * IS an INTEGER epoch (#2034)". That flat claim has been wrong since #3912
   * gave the column one canonical UTC-text storage form; the epoch survives only
   * in a database not yet backfilled. The reason `NativeSQLStrategy` needs the
   * coercion is unchanged — it binds outside the driver's builder — and the
   * storage fact itself is stated in ONE place, on
   * `AnalyticsServiceConfig.coerceTemporalFilterValue` in `analytics-service.ts`
   * (#16737).
   *
   * [#16322] A bare string is a member of the CLOSED date-range preset
   * vocabulary (#16041) and is lowered to a real window by
   * `@objectstack/core`'s `resolveAnalyticsDateRangeString` — the same call
   * `driver-memory`'s cube face makes, so this is not a second interpretation
   * but the only one. Anything else is REFUSED with the ADR-0112
   * `400 ANALYTICS_DATE_RANGE_UNRECOGNIZED` envelope.
   *
   * ⛔ It used to degenerate to the single point `[s, s]` — MEASURED on the
   * dataset door, which does not Zod-parse its selection: `last_30_days`
   * compiled to `created_at >= 'last_30_days' AND created_at <= 'last_30_days'`
   * on both SQL strategies, and so did `'not a range at all'`, and so did
   * `'today'`. A nonsense point window is not a narrower query, it is a
   * DIFFERENT query whose answer depends on how the backend happens to compare
   * a vocabulary word against a timestamp — which is precisely how the two
   * backends came to answer one bad input with opposite wrong answers.
   *
   * [commit 86c505286] An oddly-sized array is REFUSED with the same envelope, by the one
   * `explicitDateRangeWindow` every face in this package now calls. ⛔ The
   * per-face fallback this replaced — take the first two entries, a one-entry
   * array degenerating to a point — was one of THREE readings of the same
   * document (the native-SQL face dropped the window to all of history, the
   * preview face left the upper bound unwritten), and the contract declares the
   * arm two-element, so there is nothing here to guess.
   */
  private dateRangeBounds(
    cube: Cube,
    query: AnalyticsQuery,
    dateColumn: (member: string) => boolean,
  ): Array<{ member: string; field: string; bounds: Record<string, unknown> }> {
    const out: Array<{ member: string; field: string; bounds: Record<string, unknown> }> = [];
    for (const td of query.timeDimensions ?? []) {
      if (!td.dateRange) continue;
      // [#16322] The STRING arm is the CLOSED preset vocabulary, resolved by
      // the one shared lowering `driver-memory`'s cube face also calls — so a
      // dashboard's `last_30_days` opens on the same instant on every backend,
      // and a string outside the vocabulary is REFUSED here rather than
      // degenerating to a point window bound with the literal name.
      if (!Array.isArray(td.dateRange)) {
        const window = resolveAnalyticsDateRangeString(td.dateRange, { timezone: query.timezone });
        out.push({
          member: td.dimension,
          field: this.resolveFieldName(cube, td.dimension, 'dimension'),
          // A window this path RESOLVED states its own upper reading: every
          // preset stops BEFORE its end instant (`$lt`, so two adjacent windows
          // cannot both count a row stamped on the boundary — #16179's
          // memory-side repair, same rule on this side), the three rolling ones
          // before tomorrow begins, as `today` does. [#27172] On a `date`
          // column it is the calendar days it covers in the reference zone,
          // the pair `dateRangeWindowBounds` spells for every face.
          bounds: dateRangeWindowBounds(window, query.timezone, dateColumn(td.dimension)),
        });
        continue;
      }
      // ⛔ The CALLER's explicit window is untouched, bound for bound: `$lte`
      // on a bound they wrote is the reading this face has published since it
      // existed (#16179), and the shared lowering at the engine's `where` seam
      // owns the calendar-day → instant translation for it (ADR-0053 D-D1 item
      // 8; the echo renders the same lowering).
      const [start, end] = explicitDateRangeWindow(td.dateRange);
      out.push({
        member: td.dimension,
        field: this.resolveFieldName(cube, td.dimension, 'dimension'),
        bounds: { $gte: start, $lte: end },
      });
    }
    return out;
  }

  /**
   * One leaf as the operand the engine's `FilterCondition` expects.
   *
   * [#5526] The comparand is passed through UNCONVERTED. That is the whole of
   * this path's share of the fix: the engine compares against the value as
   * STORED, and a leaf now carries the value the author wrote, so `'007'` stays
   * `'007'`, `true` stays `true` and `7` stays `7` with nothing in between to
   * re-type them. The two `coerceFilterValueForObjectQL` calls this replaced
   * existed only to undo `stringifyForCube`, and undoing it required guessing.
   *
   * The four LIKE-family arms and `$icontains` are the exception, and a
   * contract one: `filter.zod.ts` declares `$contains` / `$notContains` /
   * `$startsWith` / `$endsWith` / `$icontains` as `z.string()`, so this PRODUCER
   * must hand the engine a real string — `String(…)`, the same normalisation
   * `like-pattern.ts` applies at the two SQL emitters and `driver-sql`'s
   * `applyLike` applies at the driver, so one `$contains` means one thing on
   * every face (#5567's invariant).
   *
   * [#5234] Those `String(…)` calls now only ever see a value that renders
   * faithfully: `fieldLeaves` refuses an object comparand on this family before a
   * leaf exists (and, for `$icontains`, any empty or non-string one, #20068).
   * That ordering is load-bearing rather than incidental — this arm
   * is a PRODUCER for the engine, so stringifying an object here would have
   * laundered it into `'[object Object]'` and handed a driver a perfectly
   * well-typed string. A strict driver downstream could never have seen the shape
   * it was strict about, which is why the guard sits at the door and not here.
   */
  private convertFilter(operator: string, values?: unknown[]): unknown {
    // [#20918] The null predicates reach the engine in the engine's OWN
    // spelling, `{ $null: false }` / `{ $null: true }`: the shared lowering
    // (`lowerFilterCondition`, run at the engine's `where` seam) emits exactly
    // these for the NULL-safe guards of a `$not` operand (#5146) and of the
    // negative-polarity operators (#5298), and `driver-sql` applies them on
    // every column. These two leaves carry the same guards out of this
    // package's `where` door, so their spelling decides whether such a filter
    // is served at all. They used to be `{ $ne: null }` and the bare `null`,
    // which `driver-sql` refuses over a multi-valued lookup's JSON column (a
    // scalar comparison and the bare equality spelling, #7398): so
    // `{ $not: { owners: { $contains: 'u1' } } }` answered `400 INVALID_FILTER`
    // here while the engine and the native strategy answered its rows. In the
    // lowering's own spelling the engine also recognises the guard as one it
    // already carries, instead of adding a second beside it.
    if (operator === 'set') return { $null: false };
    if (operator === 'notSet') return { $null: true };
    // [#20445] `$empty` goes to the engine as the canonical operator the
    // author wrote — never as a local expansion into `$null` / `$eq: ''`
    // fragments, which could not spell the multi-value row at all (an empty
    // list is refused as an equality comparand, ruling 乙 on #19757). The
    // engine resolves the field's declared row against its own metadata.
    if (operator === 'empty') return { $empty: true };
    if (operator === 'notEmpty') return { $empty: false };
    if (!values || values.length === 0) return undefined;

    const v0 = values[0];
    // A COPY, not the leaf's own array: the `$in` / `$nin` operand below travels
    // into the filter object the engine receives, and a node of this tree is
    // never shared (see `falseNode`). The old `values.map(coerce…)` copied as a
    // side effect of converting; dropping the conversion must not drop the copy.
    const all = [...values];
    switch (operator) {
      // [#7598] IMPLICIT equality for a literal, EXPLICIT `$eq` for a field
      // reference — the branch is on the COMPARAND, not on the operator, which
      // is the same fix and the same reasoning #7597 applied to
      // `parseFilterAST`, the spec's own lowering sink.
      //
      // `{ amount: 5 }` is implicit equality and every backend reads it that
      // way. `{ amount: { $field: 'budget' } }` is NOT: it is a field-spec
      // object whose only key is `$field`, which no backend reads as an
      // equality — `driver-sql` sees an unrecognised operator key and the
      // memory evaluator sees a comparand it never resolves. So the bare return
      // was correct for four years' worth of literals and silently wrong for
      // the one comparand the 2026-08-12 ruling routes HERE on purpose: with it,
      // `{ amount: { $eq: { $field: 'budget' } } }` — the shape
      // `compileCelToFilter` emits for a field-to-field CEL rule, and the shape
      // `canHandle` now declines native SQL for — would arrive at the driver as
      // something the driver cannot read, so the capability B exists to serve
      // would fail on its single most important spelling. Its five siblings
      // (`$ne`/`$gt`/`$gte`/`$lt`/`$lte`) were never affected: they emit their
      // operator explicitly two lines down.
      // [#25808] …and for a now-anchored comparand, for the same reason: the
      // bare `{ at: { $now, addDays } }` is a field-spec object whose keys no
      // backend reads as an equality; `{ $eq: … }` is the spelling that compiles.
      case 'equals': return isFieldReference(v0) || isNowAnchor(v0) ? { $eq: v0 } : v0;
      case 'notEquals': return { $ne: v0 };
      case 'gt': return { $gt: v0 };
      case 'gte': return { $gte: v0 };
      case 'lt': return { $lt: v0 };
      case 'lte': return { $lte: v0 };
      // [#5557] `contains` was `{ $regex: values[0] }` — the comparand dropped
      // VERBATIM into a regex position while its three siblings below already
      // passed as canonical spec operators. Three things were wrong with that,
      // and none of them waits on #4706's ruling about what `$regex` should
      // mean:
      //
      //   1. `$regex` is not in `filter.zod.ts`'s `FILTER_OPERATORS`, so this
      //      was a PRODUCER emitting an operator the contract does not declare
      //      (Prime Directive #12 — fix the producer, not the consumers).
      //   2. `compileScopedFilterToSql` in this very package is a
      //      `FilterCondition` consumer and fails closed on `$regex`, so one
      //      filter tree no longer travelled between two consumers of the same
      //      contract sitting in the same directory.
      //   3. On a backend that reads `$regex` as a real regex — driver-memory's
      //      `memory-matcher.ts` did, deliberately, for plugin-auth's adapter,
      //      until #4706 retired `$regex` (commit `8fec76a2b` has since retired
      //      the matcher too) — an unescaped comparand changes what the author
      //      asked for: `a.b` also matched `axb`, and `50% (+)` did not compile at all, so
      //      the `catch { return false }` answered zero rows in silence.
      //      `driver-sql` meanwhile compiles `$regex` to a substring LIKE, so
      //      the same widget returned different row sets per driver.
      //
      // `MONGO_TO_CUBE_OP` maps `$contains` → `contains` and nothing else does,
      // so returning `$contains` here is the round trip of the author's own key.
      case 'contains': return { $contains: String(v0) };
      // `notContains` had no arm and fell to the `default` below, which returns
      // a BARE VALUE — i.e. `{field: 'x'}`, an equality. "does not contain x"
      // was compiled as "equals x". These three pass through as the canonical
      // spec operators every driver implements directly, so an anchored match
      // stays anchored rather than depending on regex dialect (#4128).
      case 'notContains': return { $notContains: String(v0) };
      case 'startsWith': return { $startsWith: String(v0) };
      case 'endsWith': return { $endsWith: String(v0) };
      // [#20098] The case-INSENSITIVE twin (#6520) had no arm, so every
      // `$icontains` — a valid `'acme'` included — fell to the `default:` below
      // and `/analytics/query` answered an uncoded 500 on a datasource this
      // strategy serves, while the native face and the echo served the rows.
      // Like the four above it passes through as the canonical spec operator
      // (`FILTER_OPERATORS` declares `$icontains`), and the ASCII-only fold
      // (#4706 Q1 = A) stays where every other face gets it: the engine and
      // the driver. ⛔ No fold here — lower-casing the comparand would answer
      // `'café'` for `'CAFÉ'`, a row the contract excludes — and no `$regex`
      // (#5557). `String(…)` is the family's normalisation, and an identity on
      // everything that can arrive: the door refuses an empty or non-string
      // comparand before a leaf exists (#20068).
      case 'icontains': return { $icontains: String(v0) };
      case 'in': return { $in: all };
      case 'notIn': return { $nin: all };
      default:
        // Was `return v0` — a silent reinterpretation of the operator as an
        // equality, the write-side twin of the normalizer's dropped predicate
        // (#4128). Every operator `normalizeAnalyticsFilters` can emit is
        // handled above, so reaching here means the two drifted apart.
        throw new Error(
          `[analytics] ObjectQL strategy cannot express filter operator "${operator}". ` +
          `Treating it as an equality would silently query something the author did not ask for.`,
        );
    }
  }

  private extractObjectName(cube: Cube): string {
    return aggregateObjectOf(cube);
  }

  /**
   * [#7598] The query's `where`, lowered — the same input
   * `NativeSQLStrategy.canHandle` scans, so the strategy that DECLINED and the
   * echo that refuses read one shape rather than two.
   *
   * A throw from the lowering is swallowed for the same reason it is there: the
   * `where` is malformed either way and `normalizeAnalyticsFilterTree` below
   * refuses it with the message and envelope it has always had. This helper's
   * only job is finding a reference, and there is none to find in a filter that
   * does not lower.
   */
  private loweredWhere(query: AnalyticsQuery): unknown {
    try {
      return lowerAnalyticsWhere(query);
    } catch {
      return null;
    }
  }

  /**
   * The dimensions this query PROJECTS, in the order the result carries them:
   * every `dimensions` entry, then every granular `timeDimensions` entry that
   * is not already one of them.
   *
   * `timeDimensions` is not merely a filter carrier. An entry with a
   * `granularity` is GROUPED BY — see the `td.granularity` sites that build
   * groupBy here, in `generateSql` and in the cross-object path — so its
   * bucket is a COLUMN of the result; an entry without one only contributes a
   * `dateRange` predicate and must NOT be projected.
   *
   * Grouping, row mapping and {@link buildFieldMeta} have to agree on exactly
   * that set. When they did not, a bucketed query returned rows carrying only
   * the measures and a `fields` list that never mentioned the bucket — a trend
   * chart got N values and no x-axis (#4033) — even though the SQL had
   * selected `date_trunc(…) AS "<dim>"` all along. One definition, every
   * consumer — [#21267] including the analytics door's order-key rule, which
   * is why the body lives in `order-key-door.ts`.
   */
  private projectedDimensions(query: AnalyticsQuery): string[] {
    return projectedDimensions(query);
  }

  private buildFieldMeta(query: AnalyticsQuery, cube: Cube): Array<{ name: string; type: string }> {
    const fields: Array<{ name: string; type: string }> = [];
    for (const dim of this.projectedDimensions(query)) {
      const d = this.lookupMember(cube, dim, 'dimension');
      fields.push({ name: dim, type: d?.type || 'string' });
    }
    if (query.measures) {
      for (const m of query.measures) {
        fields.push({ name: m, type: 'number' });
      }
    }
    return fields;
  }
}

/** [relation group join] A declared 4xx: a verdict the FK-expand re-derives in its own order and words. */
function isClientRefusal(error: unknown): boolean {
  const status = (error as { status?: unknown } | null | undefined)?.status;
  return typeof status === 'number' && status >= 400 && status < 500;
}
