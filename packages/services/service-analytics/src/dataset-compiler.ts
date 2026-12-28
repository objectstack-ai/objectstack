// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { Cube, Metric, Dimension as CubeDimension, CubeJoin } from '@objectstack/spec/data';
import type { ValueShapeFieldDef } from '@objectstack/spec/data';
import {
  AGGREGATE_FIELD_TYPE_COMPATIBILITY,
  AggregationFunction,
  isAggregateCompatibleWithFieldType,
  isMultiValueField,
  isVirtualSearchField,
  virtualFieldAggregateRemedy,
} from '@objectstack/spec/data';
import type { Dataset, DatasetMeasure, DatasetDimension } from '@objectstack/spec/ui';
import {
  DATASET_DURATION_AGGREGATES,
  DATASET_DURATION_FIELD_TYPE,
  DATASET_DURATION_UNIT_SECONDS,
  resolveI18nLabel,
} from '@objectstack/spec/ui';
import type { FilterCondition } from '@objectstack/spec/data';
import { datasetInvalidError } from './dataset-refusal.js';
import { assertMeasureCurrenciesCoherent, type DeclaredCurrency } from './measure-currency-coherence.js';
import {
  assertDerivedMeasureUnitsCoherent,
  assertRecordModeMeasuresGroupable,
  type DeclaredRecordUnit,
} from './measure-record-mode-grouping.js';
import { TEMPORAL_SOURCE_FIELD_TYPES } from './measure-result-type.js';
import type { DurationMeasureSpec } from './strategies/types.js';
import { compileBalance, type BalanceMeasureSpec } from './balance-measure.js';
import type { ReverseSignMeasures } from './reverse-sign-measure.js';

/**
 * Dataset → Cube compiler (ADR-0021 D-A=(c), WS2).
 *
 * Lowers a declarative `dataset` (base object + included relationships +
 * declared dimensions/measures + derived measures) into the existing Cube
 * analytics runtime model. The author never writes an `ON` clause: joins are
 * DERIVED from the `include` relationship names and the dotted `relationship.field`
 * references on dimensions/measures, matching the NativeSQLStrategy convention
 *   `<parentTable>.<relationship> = <relationship>.id`.
 *
 * Safety (D-C): every dotted field reference must point at a relationship that
 * the dataset explicitly declared in `include`; otherwise the compile fails.
 * The returned `allowedRelationships` set is the join allowlist the strategy
 * enforces at SQL-build time.
 */

/**
 * Aggregates v1 does NOT compile to the Cube SQL switch — surfaced as a clear error.
 *
 * **EMPTY since #6188, and deliberately kept.** It named `array_agg` and
 * `string_agg`: the two aggregates the spec declared and this runtime could not
 * lower. ADR-0049 resolved that the honest way round — both were retired from
 * `AggregationFunction` itself, so they are now refused one layer earlier, by
 * the parse, with a prescription that tells the author what to do instead.
 * `count_distinct` was the third unlowered function on the SQL drivers and was
 * NOT retired (maintainer ruling, 2026-08-07): this compiler lowers it already,
 * and the driver-side implementation follows on its own card.
 *
 * The set stays because it is one half of an arithmetic the lockstep tests
 * enforce (`SUPPORTED = spec vocabulary − this`), and that arithmetic is what
 * stops the next aggregate added to the spec from reaching the strategy's
 * `default` and returning a row count in place of the requested value. Empty is
 * the correct current reading — every declared aggregate is lowered — not a
 * leftover.
 */
export const UNSUPPORTED_AGGREGATES = new Set<string>();

/**
 * What v1 *can* lower — derived from the spec's vocabulary rather than restated.
 *
 * The list used to be hand-written prose inside the error message below, which
 * made it a third copy of one vocabulary (after `AggregationFunction` and the
 * `native-sql-strategy` switch) with nothing keeping the three in step. An
 * aggregate added to the spec would have passed this gate, been reported as
 * supported by that message, and then hit the strategy's `default` — returning
 * a row count in place of the requested number. objectui#2945.
 */
export const SUPPORTED_AGGREGATES: string[] = AggregationFunction.options
  .filter((a: string) => !UNSUPPORTED_AGGREGATES.has(a));

export interface DerivedMeasureSpec {
  name: string;
  op: 'ratio' | 'sum' | 'difference' | 'product';
  of: string[];
}

export interface CompiledDataset {
  /** The Cube the dataset compiles to (consumed by the strategy chain). */
  cube: Cube;
  /**
   * Every join alias the dataset may use — each declared `include` path AND its
   * intermediate prefixes (ADR-0071). The join allowlist (D-C): the
   * NativeSQLStrategy rejects any join alias not in this set.
   */
  allowedRelationships: Set<string>;
  /** Derived measures, computed post-aggregation by the executor (Q1). */
  derived: DerivedMeasureSpec[];
  /** Definition-level filter (the dataset's intrinsic scope). */
  filter?: FilterCondition;
  /** Per-measure scoped filters, keyed by measure name (applied by executor). */
  measureFilters: Record<string, FilterCondition>;
  /**
   * [#25778] Duration measures, keyed by measure name — NOT in `cube.measures`
   * (a cube metric reads one column, a duration two). Carried to the
   * strategies on the dataset-scope channel; see `DatasetScope.measureDurations`.
   */
  durations: Record<string, DurationMeasureSpec>;
  /**
   * [#46444] Balance measures, keyed by measure name. Each is in
   * `cube.measures` too; only the executor applies the balance, and the
   * service refuses the measure to any query that did not come through it
   * (`balance-measure.ts`).
   */
  balances: Record<string, BalanceMeasureSpec>;
  /**
   * [#46445] The measures answered with the opposite sign. Each is a plain sum
   * in `cube.measures`; only the executor turns it (`reverse-sign-measure.ts`).
   */
  reversedSigns: ReverseSignMeasures;
}

/**
 * The related object reached by traversing a relationship: its logical object
 * name (used to resolve the NEXT hop in a multi-hop chain — ADR-0071) and its
 * physical table name (the join target).
 */
export interface RelationshipTarget {
  object: string;
  table: string;
}

/**
 * Resolves a relationship name on a base object to the related object/table,
 * using the runtime's object graph. Optional: when omitted the compiler trusts
 * the declared `include` names (the NativeSQLStrategy convention assumes the
 * relationship name equals the related table name).
 *
 * May return a bare table-name `string` (legacy single-hop: object name is
 * assumed equal to the table) or a {@link RelationshipTarget} (required to
 * traverse further along a multi-hop path, where object differs from table for
 * namespaced objects).
 */
export type RelationshipResolver = (
  baseObject: string,
  relationshipName: string,
) => string | RelationshipTarget | undefined;

/**
 * Optional probes the compiler consults to reject metadata that is decidable
 * BEFORE any query runs. Every probe is optional and every one of them is
 * tiered "cannot answer, do not block" (the same stand-down as
 * `isRegisteredObject` / `getObjectFieldNames` on `AnalyticsServiceConfig`):
 * a host without a data engine compiles exactly as it did before.
 */
export interface DatasetCompileOptions {
  /**
   * [#5115] The datasource `objectName` is BOUND to, or `undefined` when nothing
   * authoritative can answer (no data engine, unknown object) — or when nothing
   * binds the object at all and it rides the deployment's default datasource.
   *
   * With it the compiler can settle at COMPILE time what #5033 could only
   * report at QUERY time: a dataset whose join crosses datasources declares a
   * statement no driver can execute, because the analytics engine lowers the
   * whole dataset into ONE SQL statement on the base object's datasource.
   *
   * [#5288] What the host supplies here changed shape, the rule below did not.
   * It used to be the object's DECLARED `datasource` — step 1 of the five
   * `ObjectQL.getDriver` routes by — so an object placed by a
   * `datasourceMapping` rule, by the ADR-0057 §3.6 lifecycle split, or by its
   * package's `defaultDatasource` answered `'default'` and was read here as
   * unanswered. The built-in host (`plugin.ts`) now asks the engine's own
   * resolver instead, so those three placements ARE visible from here and a join
   * between two objects bound to two different datasources is decidable
   * whichever mechanism bound them.
   *
   * Still deliberately UNANSWERED: `'default'`, and the object that no rule
   * places anywhere. The deployment's default driver keeps its natural name
   * (#3826), so "rides the default" is reported as `undefined` rather than as a
   * name — which means a join from a bound object to a default-riding one stays
   * undecidable here and remains the query-time diagnostic's business (#5288
   * records this boundary; widening it is #5115's follow-up, not this rule's).
   * See {@link compileDataset}.
   */
  getObjectDatasource?: (objectName: string) => string | undefined;
  /**
   * ADR-0062 D6 — is `objectName` federated (bound to an external datasource)?
   *
   * A federated participant is EXEMPT from the cross-datasource rejection:
   * `NativeSQLStrategy.canHandle` already declines a cube whose base or joined
   * object is external, so such a dataset is served by the ObjectQL FK-expand
   * path (two reads, joined in memory) — which crosses datasources by
   * construction. Rejecting it here would break a path that works today.
   */
  isExternalObject?: (objectName: string) => boolean;
  /**
   * [#16737 / #16099] The DECLARATION of `field` on `objectName` — its
   * `FieldType` and its `multiple` flag — or `undefined` when nothing
   * authoritative can answer. Supplied by the host from the same
   * `AnalyticsServiceConfig.sourceFieldMeta` the result-column enrichment
   * reads, in the shape the strategies' `declaredValueShape` hook carries.
   *
   * It is what makes {@link assertAggregateFieldTypeCompatible} decidable at
   * COMPILE time — the compile leg of the director ruling (decision batch #59,
   * 2026-09-06: "both legs, table in spec"), whose table is
   * `AGGREGATE_FIELD_TYPE_COMPATIBILITY` in `@objectstack/spec`. Absent hook,
   * unknown object, unknown field → the pair is not judged, matching every
   * other probe on this interface.
   *
   * [#20912] It carries the declaration, not the type alone, because the
   * table is per TYPE and cannot see `multiple: true`: a `select` flagged
   * `multiple` is a list stored as JSON, and `count_distinct` over it splits
   * across backends exactly as over `tags`. This option was
   * `declaredFieldType` (the type alone) until then.
   */
  declaredValueShape?: (objectName: string, field: string) => ValueShapeFieldDef | undefined;
  /**
   * [ADR-0144, M0-3] The declared CURRENCY of `field` on `objectName` — its
   * type, its `fixed` code and its `record` code field — or `undefined` when
   * nothing authoritative can answer. Supplied by the host from the same
   * `AnalyticsServiceConfig.sourceFieldMeta` the result-column currency chain
   * reads, so the compile-time guards of `measure-currency-coherence.ts` judge
   * the currency the column would print. Absent → only an explicit measure
   * `currency` is known, and the guards judge what that alone proves.
   */
  declaredCurrency?: (objectName: string, field: string) => DeclaredCurrency | undefined;
  /**
   * [ADR-0158 U7 R1] The declared record UNIT of `field` on `objectName`:
   * `{ unitField }` for a `unitMode: 'record'` quantity, `{}` for a field the
   * host knows with no record unit, `undefined` when nothing authoritative can
   * answer. Supplied by the host from the same
   * `AnalyticsServiceConfig.sourceFieldMeta` the cube's record-unit door reads,
   * so the compile-time guards of `measure-record-mode-grouping.ts` judge the
   * unit field that door would require.
   */
  declaredRecordUnit?: (objectName: string, field: string) => DeclaredRecordUnit | undefined;
}

/** Map a dataset measure's aggregate to the Cube metric `type`. */
function aggregateToMetricType(m: DatasetMeasure): Metric['type'] {
  // Only reached for non-derived measures, where the spec refinement guarantees
  // an aggregate; guard defensively so the type narrows from `optional`.
  if (!m.aggregate) {
    throw new Error(`[dataset-compiler] non-derived measure "${m.name}" has no aggregate`);
  }
  if (UNSUPPORTED_AGGREGATES.has(m.aggregate)) {
    // [#5367] `DATASET_INVALID` / 400 — the aggregate is the dataset author's
    // choice, and the message already names the ones that would work.
    //
    // Unreachable while `UNSUPPORTED_AGGREGATES` is empty (#6188 retired its two
    // members from the spec, which now refuses them at parse). Kept as the
    // landing site for the next aggregate the spec declares before this runtime
    // can lower it: without it that aggregate reaches the strategy's `default`
    // and comes back as a row count. The lockstep suite is what decides which
    // of the two states we are in, so this branch cannot rot unnoticed.
    throw datasetInvalidError(
      `[dataset-compiler] measure "${m.name}" uses aggregate "${m.aggregate}" which is ` +
      `not supported by the v1 dataset runtime (supported: ${SUPPORTED_AGGREGATES.join(', ')}).`,
    );
  }
  return m.aggregate as Metric['type'];
}

/**
 * WHY the pair diverges, chosen by what the aggregate does with the values.
 * ⛔ A sentence of explanation, never a verdict: which pairs are accepted is
 * read off `AGGREGATE_FIELD_TYPE_COMPATIBILITY` in `@objectstack/spec` and is
 * not restated anywhere in this package.
 *
 * The two halves are the same split `measureResultType` makes, and each names
 * the divergence its own class really has:
 *
 * - `sum` / `avg` DERIVE a new number, so a non-numeric storage form is read as
 *   arithmetic by whichever dialect is underneath (#16737 measured both halves:
 *   SQLite answers the average YEAR of an ISO column, Postgres raises 42883).
 * - [#17560] `min` / `max` SELECT one of the stored values, so what diverges is
 *   the ORDER — collation-dependent for text on every backend, and absent
 *   altogether where the storage form has no ordering operator (`min(jsonb)`
 *   does not exist on PostgreSQL).
 * - [#20808] `count_distinct` COMPARES the stored values for equality, and
 *   reaches this sentence only over a JSON-stored field (the table's
 *   `count_distinct` row refuses the structured-JSON and multi-option types;
 *   [#20912] `isMultiValueField` refuses a multi-capable type declared
 *   `multiple: true`, and `column` then names the flag): the in-memory driver
 *   counted equal documents apart, SQLite compared the serialized text, and
 *   PostgreSQL has no equality operator for `json`.
 *
 * `count` accepts every type and never reaches this sentence.
 */
const DIVERGENCE_BY_AGGREGATE = (aggregate: string, fieldType: string, column = `\`${fieldType}\` column`): string =>
  aggregate === 'count_distinct'
    ? `"${aggregate}" COMPARES the stored values for equality, so over a ${column} `
      + 'the answer is decided by how each backend compares a JSON-stored value rather than by '
      + 'the data — one counts every row apart, one compares the serialized text, another has no '
      + 'equality for the type and fails at query time — and one dataset would mean two things '
      + 'on two deployments. '
  : aggregate === 'min' || aggregate === 'max'
    ? `"${aggregate}" SELECTS one of the stored values, so over a \`${fieldType}\` column the `
      + 'answer is decided by the ORDER the SQL dialect happens to impose rather than by the '
      + 'data — string order is collation-dependent, and some storage forms have no ordering '
      + 'operator at all — and one dataset would mean two things on two deployments. '
    : `"${aggregate}" derives a NUMBER from the `
      + `stored values, so over a \`${fieldType}\` column the answer is decided by the SQL `
      + 'dialect rather than by the data — one coerces the stored form to a number and returns '
      + 'something plausible, another has no such function and fails at query time — and one '
      + 'dataset would mean two things on two deployments. ';

/**
 * The one sentence of PRESCRIPTION a refusal adds after naming the accepted
 * set — chosen by the source field's class and by the aggregate, because the
 * author's way forward is not the same one for every refused pair. ⛔ It
 * prescribes; it never re-states which pairs are accepted (that is the table's
 * line above it).
 *
 * The temporal sentence is the one #16737 measured and shipped; [#25778] its
 * second half named a stored "days open" number as the only way to a duration,
 * and now names the `duration` measure that answers one without a stored copy.
 * The deriving sentence is #16099's
 * generalisation: counting is the aggregate that reads no arithmetic off a
 * value, so it is what an author who wanted "how much text is there" actually
 * wants. [#17560] The selecting sentence is the third: an author who wrote
 * `min` over a text column wanted a FIRST ROW, and a sort delivers that in one
 * declared order instead of asking each backend for its own smallest value.
 * [#20808] The distinct sentence is the fourth: `count_distinct` over a
 * JSON-stored field has no value every backend compares alike, so the author
 * counts rows, or counts distinct a scalar field holding the part they meant.
 * The other two non-temporal sentences no longer say `count_distinct` accepts
 * every type: since #20808 it accepts every type but the JSON-stored ones.
 * [#24426] A VIRTUAL field (`formula`) is answered first, and not here: its
 * sentence is the spec's `virtualFieldAggregateRemedy`, the one the lint leg
 * prints too — a field of its return type carrying the same `expression`, aggregated in its place, with a
 * count named only as a different question. A count is no way to a total.
 */
const REMEDY_BY_SOURCE_CLASS = (fieldType: string, aggregate: string): string => {
  const virtual = virtualFieldAggregateRemedy(aggregate, fieldType);
  if (virtual !== undefined) return virtual;
  return TEMPORAL_SOURCE_FIELD_TYPES.has(fieldType)
    ? 'For a temporal field, `min`/`max` return a real instant; the time BETWEEN two `datetime` '
      + 'fields of a record is a `duration: { from, to, unit }` measure, aggregated by '
      + `${DATASET_DURATION_AGGREGATES.join(' / ')}.`
    : aggregate === 'count_distinct'
      ? 'For a JSON-stored field, `count` counts the rows; a distinct count has to be taken '
        + 'over a field that stores one scalar value, so store the part you count in a field '
        + 'of its own and `count_distinct` that field.'
    : aggregate === 'min' || aggregate === 'max'
      ? 'For a field with no backend-independent order, `count` accepts every type because it '
        + 'reads no value, and `count_distinct` every type but the JSON-stored ones; a "first" '
        + 'or "last" record is a SORT on the record list, which orders once in a declared '
        + 'direction, not an aggregate that asks every backend for its own smallest value.'
      : 'For a non-numeric field, `count` accepts every type because it reads no value, and '
        + '`count_distinct` every type but the JSON-stored ones; a quantity that should be '
        + 'added up has to be stored as a numeric field and aggregated as one.';
};

/**
 * [#16737 / #16099 / #17560] Refuse a measure whose AGGREGATE cannot meaningfully
 * consume its field's declared TYPE — the compile leg of the director ruling
 * (decision batch #59, 2026-09-06: "both legs, table in spec"; the table is
 * `AGGREGATE_FIELD_TYPE_COMPATIBILITY` in `@objectstack/spec`, #16353), judging
 * every aggregate since decision batch #127 (2026-09-13, #17560).
 *
 * ## The shape this closes
 *
 * `{ aggregate: 'avg', field: 'submitted_at' }` over a `Field.datetime`
 * compiled to `AVG(submitted_at)` and reached the backend, where the ANSWER is
 * a property of the dialect rather than of the data. Both halves were measured
 * on this card:
 *
 * ```
 * -- SQLite (better-sqlite3), the canonical storage form (#3912)
 * select typeof(submitted_at), submitted_at from clm_contract limit 1;
 *   text|2026-05-19T00:00:00.000Z
 * select avg(submitted_at) from clm_contract;
 *   2025.5                      -- text->numeric coercion: the average YEAR
 *
 * -- PostgreSQL 16.13
 * select avg(submitted_at) from clm_contract;
 *   ERROR:  function avg(timestamp with time zone) does not exist   -- 42883
 * ```
 *
 * ⭐ The SQLite half is the dangerous one, and the reason this refusal is a
 * refusal rather than a definition: `2025.5` is not a number a reader can tell
 * is wrong. Fed to `derived: { op: 'difference', of: [avg_a, avg_b] }` it
 * became `-0.85` on a tile labelled "average cycle time delta" — exactly what a
 * correct answer looks like. Postgres at least fails loudly; the DEV datasource
 * in this platform's default flow is SQLite, so the plausible number is what
 * ships (Prime Directive #12).
 *
 * ## Why compile time, and why that also covers `derived`
 *
 * `derived` measures reference other measures BY NAME, and the executor expands
 * a selected derived measure into its `of` dependencies before querying. Both
 * are downstream of THIS loop: a dataset carrying an incompatible base measure
 * never finishes compiling, so no `derived` op can be handed its output. That
 * is the whole of `derived` coverage — there is no second gate to keep in step,
 * which is why the refusal is placed on the measure and not on the consumer.
 *
 * ## ⭐ Scope: EVERY aggregate, through this one door [#17560]
 *
 * The verdict is the spec predicate's — ⛔ no row is restated here — and there
 * is no second scope on top of it. All six `AggregationFunction` members are
 * judged against `AGGREGATE_FIELD_TYPE_COMPATIBILITY`, so a pair the table
 * refuses answers `DATASET_INVALID` / 400 whichever aggregate wrote it.
 *
 * ⚠️ **This gate used to judge only the DERIVING aggregates** (`sum` / `avg`),
 * on the ground that `min` / `max` merely SELECT a stored value. The scope
 * condition — `if (!DERIVING_AGGREGATES.has(aggregate)) return;` — is gone, and
 * the director ruling of decision batch #127 (2026-09-13, #17560) is why, in
 * one pass rather than per field class:
 *
 * - The **string classes** (`text`, `select`, `lookup`, `autonumber`, …) stay
 *   REFUSED, as decision batch #59 ruled. The "ruled C — the table is to be
 *   AMENDED to accept them" note this file used to carry, and the #17513 it
 *   cited, had no ruling behind them; the one recorded ruling on the table says
 *   the opposite. ⛔ The table is not amended.
 * - The **non-string classes** (`json`, `multiselect`, `vector`, `location`,
 *   the file family, …) are refused AND enforced.
 * - **`formula`** is refused on the table's own storage ground: it is VIRTUAL
 *   in SQL storage, no column is emitted, so no aggregate can be lowered to it
 *   whatever its declared `returnType` says.
 *
 * The `min` / `max` divergence is real and is the ORDER rather than the
 * arithmetic: string order is collation-dependent, so two backends answer two
 * different "smallest" values for one metadata document, and `min(jsonb)` does
 * not exist on PostgreSQL at all. `boolean` / `toggle` are not a collision in
 * any population: #16750 added both members to the `sum` / `avg` / `min` /
 * `max` rows on the authority of maintainer ruling #11152 (booleans aggregate
 * as NUMBERS on every backend, pinned by `AGGREGATION_CASES`), so the table
 * ACCEPTS them and there is nothing here to refuse.
 *
 * ⚠️ It is a BREAKING narrowing, priced before it landed: a dataset that
 * compiles `min` / `max` over a refused type today answers `DATASET_INVALID` /
 * 400 afterwards. No shipped dataset in this repository or in the measured
 * customer corpus pairs them — the 20 cases that moved were in-tree fixtures
 * typing a RESULT, not customers reading one.
 *
 * ## Tiering — "cannot answer, do not block", the same as every sibling probe
 *
 * - No `declaredValueShape` hook (no data engine wired) → not judged.
 * - A field the hook cannot resolve → not judged.
 * - A RELATIONSHIP-PATH field (`account.closed_at`) → not judged. The hook
 *   resolves a column on the BASE object, so it would answer about a different
 *   column of the same name, or about nothing; the spec module says exactly
 *   this ("a consumer that cannot resolve a field's type must NOT call the
 *   predicate with a guess").
 * - `count` with no field → nothing to judge.
 *
 * ⛔ The accepted set is NEVER restated here. It is read off the exported table
 * so the message cannot drift from the contract it enforces, and so a row
 * changed in the spec changes this refusal in the same commit.
 */
function assertAggregateFieldTypeCompatible(
  datasetName: string,
  objectName: string,
  measure: DatasetMeasure,
  declaredValueShape?: (objectName: string, field: string) => ValueShapeFieldDef | undefined,
): void {
  if (!declaredValueShape) return;
  const aggregate = measure.aggregate;
  const field = measure.field;
  if (!aggregate || !field) return;
  // A dotted reference resolves on a JOINED object; this hook answers for the
  // base one. Not judged rather than judged wrongly.
  if (field.includes('.')) return;
  const shape = declaredValueShape(objectName, field);
  if (!shape?.type) return;
  const fieldType = shape.type;
  // [#20912] …and the DECLARATION half the per-type table cannot see, asked
  // the way the engine's `count_distinct` door asks it: `isMultiValueField`
  // beside the table's row. A multi-capable type flagged `multiple: true`
  // (`select`, `lookup`, …) is a list stored as JSON — the very storage the
  // row refuses `tags` for. Only `count_distinct` can be moved by it: the
  // `sum` / `avg` / `min` / `max` rows accept no multi-capable type, and
  // `count` reads no value.
  const flaggedList = aggregate === 'count_distinct'
    && isMultiValueField(shape)
    && isAggregateCompatibleWithFieldType(aggregate, fieldType);
  // [#17560] Every aggregate is judged, through this one door. ⛔ There is no
  // scope condition here any more — the VERDICT is the spec table's and only
  // the spec table's, plus the declaration above.
  if (isAggregateCompatibleWithFieldType(aggregate, fieldType) && !flaggedList) return;

  const accepted = AGGREGATE_FIELD_TYPE_COMPATIBILITY[aggregate];
  const declared = flaggedList ? `\`${fieldType}\` with \`multiple: true\`` : `\`${fieldType}\``;
  // [#5716] `DATASET_INVALID` / 400 — a verdict about the dataset DOCUMENT,
  // decided from metadata alone before any query runs, and fixable only by the
  // author who wrote the pair.
  throw datasetInvalidError(
    `[dataset-compiler] dataset "${datasetName}" measure "${measure.name}" applies aggregate ` +
    `"${aggregate}" to field "${field}", which object "${objectName}" declares as ` +
    `${declared}. That pair is not accepted: ` +
    `${DIVERGENCE_BY_AGGREGATE(aggregate, fieldType, flaggedList ? `${declared} column` : undefined)}` +
    `"${aggregate}" accepts: ${accepted.join(', ')}` +
    `${flaggedList ? ', none of them with `multiple: true`' : ''}. ` +
    `${REMEDY_BY_SOURCE_CLASS(fieldType, aggregate)}`,
  );
}

/**
 * [#30773] Refuse a dataset DIMENSION whose field the base object declares
 * VIRTUAL — computed on read, never stored (the spec's `isVirtualSearchField`
 * / `SEARCH_VIRTUAL_TYPES`, today `formula`), whatever its `returnType`.
 *
 * A dimension is a GROUP KEY: it compiles to a cube dimension whose `sql` is
 * the field, and every query that selects it groups (or buckets) by that
 * column. No driver materialises a column for a virtual field, so since
 * #29304 every analytics face refuses that group at query time with
 * `INVALID_FIELD` / 400 at `groupBy.N` (`aggregate-query-shape-door.ts`
 * `assertGroupByTargetsAreStored`; the service's copy in
 * `dataset-date-bucket-door.ts`). Before this gate the dataset itself still
 * compiled and registered, so the author published a dimension no query could
 * serve and the refusal reached a dashboard reader instead. This is the
 * authoring half Prime Directive #12 asks for, the dimension sibling of the
 * measure's virtual-field refusal (#24426, `virtualFieldAggregateRemedy`):
 * `DATASET_INVALID` / 400 — a verdict about the dataset DOCUMENT, decided from
 * metadata alone — naming the dimension, its position and the remedy the
 * query-time doors name (store the value on a stored field and group by that).
 *
 * Tiering is the measure gate's ("cannot answer, do not block"): no
 * `declaredValueShape` hook, a field the hook cannot resolve, or a
 * RELATIONSHIP-PATH field (the hook answers for the base object only) is not
 * judged here. A dotted dimension over a virtual leaf stays the query-time
 * doors' and the lint leg's (`dimension-virtual-field-refused`), which resolves
 * the object graph. ⛔ No local type list: the verdict is the spec predicate's.
 */
function assertDimensionFieldStored(
  datasetName: string,
  objectName: string,
  dimension: DatasetDimension,
  index: number,
  declaredValueShape?: (objectName: string, field: string) => ValueShapeFieldDef | undefined,
): void {
  if (!declaredValueShape) return;
  const field = dimension.field;
  if (!field || field.includes('.')) return;
  const fieldType = declaredValueShape(objectName, field)?.type;
  if (!fieldType || !isVirtualSearchField({ type: fieldType })) return;
  throw datasetInvalidError(
    `[dataset-compiler] dataset "${datasetName}" dimension "${dimension.name}" (dimensions.${index}) groups by ` +
    `field "${field}", which object "${objectName}" declares as \`${fieldType}\` — its value is computed on read ` +
    'and never stored, so no driver materialises a column to group by, and every query selecting this dimension ' +
    `is refused. Denormalise the value onto "${objectName}" (a stored field, written when the source changes) and ` +
    'point the dimension at that field.',
  );
}

/**
 * One column of the base object by its bare name — the spec's `duration.from` /
 * `to` shape (`ANALYTICS_BASE_COLUMN`, which `@objectstack/spec` does not
 * export). Judged again here because a dataset can reach the compile without
 * passing the schema.
 */
const DURATION_BASE_COLUMN = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * [#25778] Compile one dataset measure's `duration` — the column pair, the
 * unit, and the measure's aggregate — after judging what the metadata can
 * settle before any query runs.
 *
 * - The SHAPE the spec holds at parse — each column one bare name, the unit
 *   one of `DATASET_DURATION_UNIT_SECONDS` — and the AGGREGATE, one of
 *   `DATASET_DURATION_AGGREGATES`. These are the guard for a dataset that
 *   reaches the compiler without meeting that parse (the same posture as every
 *   other `DATASET_INVALID` here): the native-SQL face writes the columns into
 *   its statement and divides by the unit's length.
 * - Each COLUMN is a field the base object declares as `datetime`, judged
 *   through the same `declaredValueShape` hook the aggregate × field-type gate
 *   reads, with the same tiering: no hook, or a field the hook cannot resolve,
 *   is not judged. A column of another declared type is refused, naming the
 *   column, its type and the one type accepted — so a `text` column holding
 *   ISO strings, or a `date`, never reaches the SQL as an instant it is not.
 *   An undeclared column is the field gate's and the database's to refuse.
 */
function compileDurationMeasure(
  datasetName: string,
  objectName: string,
  measure: DatasetMeasure & { duration: NonNullable<DatasetMeasure['duration']> },
  declaredValueShape?: (objectName: string, field: string) => ValueShapeFieldDef | undefined,
): DurationMeasureSpec {
  const { from, to, unit } = measure.duration;
  for (const [slot, column] of [['from', from], ['to', to]] as const) {
    if (typeof column === 'string' && DURATION_BASE_COLUMN.test(column)) continue;
    throw datasetInvalidError(
      `[dataset-compiler] dataset "${datasetName}" duration measure "${measure.name}" reads ` +
      `\`duration.${slot}\` ${JSON.stringify(column) ?? 'undefined'}, which names no column: it takes one ` +
      `\`${DATASET_DURATION_FIELD_TYPE}\` field of "${objectName}" by its bare name.`,
    );
  }
  if (!Object.prototype.hasOwnProperty.call(DATASET_DURATION_UNIT_SECONDS, unit)) {
    throw datasetInvalidError(
      `[dataset-compiler] dataset "${datasetName}" duration measure "${measure.name}" takes \`duration.unit\` ` +
      `${Object.keys(DATASET_DURATION_UNIT_SECONDS).join(' / ')}; it declares ${JSON.stringify(unit) ?? 'none'}.`,
    );
  }
  const aggregate = measure.aggregate;
  if (!aggregate || !(DATASET_DURATION_AGGREGATES as readonly string[]).includes(aggregate)) {
    throw datasetInvalidError(
      `[dataset-compiler] dataset "${datasetName}" duration measure "${measure.name}" takes \`aggregate\` ` +
      `${DATASET_DURATION_AGGREGATES.join(' / ')}; it declares ${aggregate ? `"${aggregate}"` : 'none'}.`,
    );
  }
  if (declaredValueShape) {
    for (const [slot, column] of [['from', from], ['to', to]] as const) {
      const fieldType = declaredValueShape(objectName, column)?.type;
      if (!fieldType || fieldType === DATASET_DURATION_FIELD_TYPE) continue;
      throw datasetInvalidError(
        `[dataset-compiler] dataset "${datasetName}" duration measure "${measure.name}" reads ` +
        `\`duration.${slot}\` "${column}", which object "${objectName}" declares as \`${fieldType}\`. ` +
        `A duration spans two \`${DATASET_DURATION_FIELD_TYPE}\` fields of the same record, because an instant is ` +
        `the one value every backend measures the time between alike; a \`${fieldType}\` field holds no ` +
        `instant. Point \`duration.${slot}\` at a \`${DATASET_DURATION_FIELD_TYPE}\` field of "${objectName}".`,
      );
    }
  }
  return {
    aggregate: aggregate as DurationMeasureSpec['aggregate'],
    from,
    to,
    unit,
    // [#6761] The same registry-locale label a cube metric gets.
    label: resolveI18nLabel(measure.label, REGISTRY_LOCALE) ?? measure.name,
    ...(typeof measure.format === 'string' ? { format: measure.format } : {}),
  };
}

/**
 * Map a dataset dimension type to the Cube dimension `type` — the one mapping
 * the compiled cube and the dataset AI tools' catalogue (`dataset-tools.ts`)
 * both read, so the catalogue names the type the query answer carries.
 */
export function dimensionType(d: DatasetDimension): CubeDimension['type'] {
  switch (d.type) {
    case 'date': return 'time';
    case 'number': return 'number';
    case 'boolean': return 'boolean';
    case 'lookup': return 'string';
    case 'string': return 'string';
    default: return 'string';
  }
}

/** The relationship PATH a dotted field traverses — all segments but the final
 *  column — or null for a base-object field. E.g. `account.owner.region` →
 *  `account.owner`; `account.region` → `account`; `region` → null. */
function fieldRelationshipPath(field: string): string | null {
  const idx = field.lastIndexOf('.');
  return idx > 0 ? field.slice(0, idx) : null;
}

/** Max relationship hops in one `include` path — base → 3 hops = 4 objects
 *  (ADR-0071; Salesforce-report-type parity). To-one chains never fan out, so
 *  this is a performance/complexity guard, not a correctness limit. */
const MAX_JOIN_HOPS = 3;

/** SQL-safe join alias for a relationship PATH. The dotted path is the author-
 *  facing form; the alias replaces dots with `__` (Cube.js convention) so each
 *  prefix is one valid identifier — quoted dotted identifiers are rejected by
 *  the read-scope SQL guard (fail-closed). Single-segment paths are unchanged,
 *  so single-hop joins stay byte-for-byte identical. */
const joinAlias = (path: string): string => path.replace(/\./g, '__');

/**
 * [#28258] The first relationship PATH along a dotted `member` whose join alias
 * is not in `allowed` (a compiled dataset's `allowedRelationships`), or `null`
 * when every hop is backed or the member names no hop.
 *
 * Hop by hop, as `NativeSQLStrategy.qualifyAndRegisterJoin` registers its joins
 * (one alias per path prefix, `account` then `account__owner`) and as its join
 * allowlist then judges each alias: `account.owner.name` over a dataset that
 * includes only `account` answers `account.owner`. The allowlist holds every
 * declared path AND its prefixes, so a fully declared path answers `null`.
 */
export function unbackedRelationshipPath(member: string, allowed: ReadonlySet<string>): string | null {
  const hops = member.split('.').slice(0, -1);
  for (let i = 1; i <= hops.length; i++) {
    const path = hops.slice(0, i).join('.');
    if (!allowed.has(joinAlias(path))) return path;
  }
  return null;
}

/**
 * [#6761] The locale this compiler resolves an inline-locale-map label at:
 * **none**, i.e. the platform source language `en` per `resolveI18nLabel`'s
 * documented nullish-tolerance.
 *
 * This is a decision, not an omission, and it is spelled as a named constant so
 * it stays visible and greppable rather than reading as a forgotten argument
 * (the resolver takes `locale` positionally for exactly that reason).
 *
 * **A compiled Cube is a REGISTRY artifact, not a response.** `registerDataset`
 * writes it into `CubeRegistry` under the dataset's name, and `getMeta()` — the
 * `/analytics/meta` face — reads it back with **no execution context at all**
 * (`IAnalyticsService.getMeta` takes `cubeName?` and nothing else, and the route
 * calls it without one). So the request locale must NOT be baked in here: a
 * cube compiled at one caller's locale and registered would answer every later
 * reader in that locale. `queryDataset` compiles through this same function and
 * registers nothing (#20356), so there is one compilation for both doors and
 * neither takes a locale. Request-scoped resolution belongs where a request is
 * in hand — `queryDataset`'s two field enrichment sites, which read
 * `context.locale`.
 *
 * **The fallback stays `d.name`, and that is safe against the `f.label == null`
 * guard** (#5199 route A / #6761). `Metric.label` and `Dimension.label` are
 * REQUIRED strings in `analytics.zod.ts`, so an unresolvable label must still
 * produce one, and the machine name is what this compiler already wrote. It
 * cannot pre-empt the document-sourced label downstream because a cube label
 * never reaches `AnalyticsResult.fields[]`: both strategies' `buildFieldMeta`,
 * the draft preview evaluator, and `DatasetExecutor`'s #5537 descriptor
 * adoption all emit `{ name, type }` only. The enrichment sites therefore still
 * see `f.label == null` and write the locale-resolved label over nothing.
 */
const REGISTRY_LOCALE: string | undefined = undefined;

export function compileDataset(
  dataset: Dataset,
  resolver?: RelationshipResolver,
  options?: DatasetCompileOptions,
): CompiledDataset {
  const include = dataset.include ?? [];

  // ── #5115 — cross-datasource joins are rejected HERE, at compile time ──────
  //
  // A dataset lowers to ONE SQL statement executed on the base object's
  // datasource (`plugin.ts` routes raw SQL by object since #5033). So a join
  // whose target lives on a DIFFERENT datasource is not a query that sometimes
  // fails — it is metadata that can never execute, and the question "which
  // datasource is each participant bound to" is fully answerable the moment the
  // dataset is compiled. #5033 made that failure loud at QUERY time (in front of
  // whoever opened the dashboard); this gate moves the same verdict to
  // registration, where the AUTHOR is still holding the metadata.
  //
  // Tiering — "cannot answer, do not block": no probe, no answer for the base
  // object, or no answer for a target ⇒ compile as before and let #5033's
  // query-time defence report it. A false ALLOW costs a loud runtime error that
  // already exists; a false REJECT would blank a working dashboard on upgrade,
  // so this gate fires ONLY on a conflict the metadata itself proves.
  //
  // What counts as an ANSWER: a non-`'default'` datasource NAME for the object.
  // Two objects bound to two different names are provably in two databases.
  //
  // `'default'` is not one. It is what `ObjectSchema.datasource` defaults to and
  // what `ObjectQL.getDriver` reads as "no explicit binding, keep looking", so
  // treating it as "the primary DB" would reject a dataset whose two objects a
  // mapping rule in fact lands on the SAME datasource, and would make the
  // verdict depend on whether the object happened to be Zod-parsed (which
  // materializes the default). It is read as UNANSWERED, as is `undefined`.
  //
  // [#5288] The probe used to report only step 1 of that resolution — the
  // DECLARED value — which left every object placed by a `datasourceMapping`
  // rule, by the ADR-0057 §3.6 lifecycle split (audit/telemetry/event → the
  // `telemetry` datasource), or by its package's `defaultDatasource` answering
  // `'default'` and therefore unanswerable here. The built-in host now asks
  // `ObjectQL.resolveEffectiveDatasource`, so this rule — unchanged — sees those
  // placements too. What it still cannot see is the object nothing binds at all:
  // that one rides the deployment's default driver and is reported as
  // `undefined`, so a join from a bound object to a default-riding one is not
  // decidable here and stays with #5033's query-time diagnostic.
  const declaredDatasource = (objectName: string): string | undefined => {
    const declared = options?.getObjectDatasource?.(objectName);
    return declared && declared.toLowerCase() !== 'default' ? declared : undefined;
  };
  const isExternal = (objectName: string): boolean =>
    options?.isExternalObject?.(objectName) ?? false;
  const baseDatasource = declaredDatasource(dataset.object);
  // Datasource ids are compared case-insensitively: an id differing only in case
  // is not evidence of two different databases, and an uncertain answer must
  // not reject.
  const sameDatasource = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const baseIsFederated = isExternal(dataset.object);
  const assertSameDatasource = (targetObject: string, path: string): void => {
    // Judgeable only when the BASE side is placed and non-federated; it is the
    // side every comparison is made against, so an unplaceable base means no
    // join can be judged (never reject every join for want of the base).
    if (!baseDatasource || baseIsFederated) return;
    if (isExternal(targetObject)) return; // served by the FK-expand path, not by one statement
    const targetDatasource = declaredDatasource(targetObject);
    if (!targetDatasource) return; // cannot answer for this target
    if (sameDatasource(targetDatasource, baseDatasource)) return;
    // [#5716] `DATASET_INVALID` / 400 — the AUTHOR's verdict, decided entirely
    // from metadata before any query runs: the dataset's `include` path and the
    // two objects' `datasource` bindings. Both are things the author (or an
    // admin) can change, and the message already names both fixes. Nothing here
    // is a runtime fault, so a 500 told the author "the platform is broken"
    // about a document they wrote.
    throw datasetInvalidError(
      `[dataset-compiler] dataset "${dataset.name}" declares a JOIN that crosses datasources: ` +
      `its base object "${dataset.object}" is on datasource "${baseDatasource}", but the joined ` +
      `object "${targetObject}" — reached via the \`include\` path "${path}" — is on datasource ` +
      `"${targetDatasource}". A dataset JOIN cannot cross datasources: the whole dataset is ` +
      `executed as ONE statement on the base object's datasource, so "${targetObject}" is simply ` +
      `not there. Fix it by binding both objects to the same datasource, or by dropping "${path}" ` +
      `from the dataset's \`include\` (and every dimension/measure that references it).`,
    );
  };

  // Resolve each declared relationship PATH into its ordered join chain, emitting
  // one Cube join per PATH PREFIX (ADR-0071 multi-hop, to-one only). The join
  // ALIAS is the full dotted path (`account.owner`), which self-describes the
  // chain: the parent alias is the path minus its last segment, the FK column is
  // that last segment. So declaring `account.owner` auto-adds the intermediate
  // `account` join, and the strategy can rebuild every `ON` from the alias alone.
  // Without a resolver, each segment's relationship name is assumed to equal both
  // the related object and its table (legacy convention / unit tests).
  const resolveHop = (fromObject: string, rel: string): RelationshipTarget => {
    if (!resolver) return { object: rel, table: rel };
    const resolved = resolver(fromObject, rel);
    if (!resolved) {
      // [#5716] `DATASET_INVALID` / 400 — the dataset's own `include` names a
      // relationship the object graph does not have: a typo or a stale dataset,
      // fixable only by the author. Sibling of the already-enveloped "…is not
      // declared in the dataset's `include`" (#5367), one step earlier in the
      // same resolution.
      //
      // ⚠️ The WORDING is left exactly as it was, and that is not an oversight:
      // it contains both "relation"(ship) and "does not exist", so
      // `analytics-service.ts`'s `isMissingSourceError` matches it — the mine
      // #5717 filed. Enveloping it does not disarm that sniffer (it reads the
      // message, not the envelope) and does not arm it either (this throw is
      // still OUTSIDE `queryDataset`'s try, which is the only reason the mine
      // has never gone off). What it DOES do is make #5717's option B — "never
      // degrade an error that declares a 4xx envelope to an empty result" —
      // able to cover this site, which before today it could not.
      throw datasetInvalidError(
        `[dataset-compiler] dataset "${dataset.name}" includes relationship "${rel}" ` +
        `which does not exist on object "${fromObject}".`,
      );
    }
    return typeof resolved === 'string' ? { object: resolved, table: resolved } : resolved;
  };
  const joins: Record<string, CubeJoin> = {};
  // The object each declared relationship PATH reaches, for the record-mode
  // measure guards (`measure-record-mode-grouping.ts`), which judge a dotted
  // measure on the object that declares its column.
  const objectOfPath = new Map<string, string>([['', dataset.object]]);
  for (const path of include) {
    const segments = path.split('.');
    if (segments.length > MAX_JOIN_HOPS) {
      // [#5716] `DATASET_INVALID` / 400 — a limit of the v1 runtime, reported
      // against a path the author wrote. Same family as the aggregate refusal a
      // few lines up ("not supported by the v1 dataset runtime", #5367): what
      // the runtime cannot do is stated as a property of the dataset, because
      // that is what the author has to change.
      throw datasetInvalidError(
        `[dataset-compiler] dataset "${dataset.name}" include path "${path}" exceeds the ` +
        `${MAX_JOIN_HOPS}-hop limit (${segments.length} hops). Deeper traversal is not supported.`,
      );
    }
    let fromObject = dataset.object;
    let prefix = '';
    for (const seg of segments) {
      prefix = prefix ? `${prefix}.${seg}` : seg;
      const target = resolveHop(fromObject, seg);
      // #5115 — every hop is a join target in the single statement, so each one
      // (not just the last segment of a path) must sit on the base datasource.
      assertSameDatasource(target.object, prefix);
      const alias = joinAlias(prefix);
      if (!joins[alias]) {
        // KEY is the SQL-safe alias; `name` carries the join TABLE; the strategy
        // rebuilds the ON clause from the alias convention (`<parent>.<seg> = <alias>.id`).
        // That derivation is now the whole contract: #18612 removed `CubeJoin.sql`
        // and `CubeJoin.relationship` (ADR-0049 enforce-or-remove), so the two
        // constants this literal used to carry are gone rather than re-synthesised
        // here. Nothing ever read them — both strategies resolve a join through
        // `cube.joins?.[alias]?.name` alone.
        joins[alias] = { name: target.table };
      }
      fromObject = target.object;
      objectOfPath.set(prefix, target.object);
    }
  }

  // The join allowlist (D-C) is every registered alias — each declared path AND
  // its intermediate prefixes — so a multi-hop field's intermediate joins pass.
  const allowedRelationships = new Set(Object.keys(joins));

  // Assert any dotted field only traverses a DECLARED relationship PATH (D-C).
  const assertDeclared = (field: string, ownerKind: string, ownerName: string) => {
    const relPath = fieldRelationshipPath(field);
    if (relPath && !joins[joinAlias(relPath)]) {
      // [#5367] `DATASET_INVALID` / 400 — a dimension/measure traversing a
      // relationship the same document never declared in `include` is the
      // dataset author's mistake, and the fix is in the document they hold.
      throw datasetInvalidError(
        `[dataset-compiler] ${ownerKind} "${ownerName}" references relationship path "${relPath}" ` +
        `via "${field}", but "${relPath}" is not declared in the dataset's \`include\`. ` +
        `Only fields along a declared relationship path are joinable.`,
      );
    }
  };

  // Compile dimensions.
  const dimensions: Record<string, CubeDimension> = {};
  for (const [index, d] of dataset.dimensions.entries()) {
    assertDeclared(d.field, 'dimension', d.name);
    // [#30773] …and the column must be STORED: a group key over a virtual field
    // is one no query can serve. Placed after the join-declaration check, as the
    // measure's type gate is, so a dotted field is refused for the reason it is
    // actually wrong before this gate stands down on it.
    assertDimensionFieldStored(dataset.name, dataset.object, d, index, options?.declaredValueShape);
    // The dimension's NAME is the key it is filed under (`dimensions[d.name]`
    // below) — the cube member carries no inner copy: #20300 retired
    // `Dimension.name` (ADR-0049 enforce-or-remove), because every consumer
    // resolves a member by its record key and nothing ever read the inner one.
    const dim: CubeDimension = {
      // [#6761] An inline locale map is a label, not a missing one. Before this,
      // the `typeof === 'string'` test dropped the map and substituted the
      // machine name, which `/analytics/meta` then published as a display title
      // (`title: 'owner'` for a dimension labelled `{ en: 'Owner', … }`).
      label: resolveI18nLabel(d.label, REGISTRY_LOCALE) ?? d.name,
      type: dimensionType(d),
      sql: d.field,
    };
    // [ADR-0149 D1/M1] The member's business definition rides onto the Cube
    // member, where `getMeta` already publishes a `description` — one text for
    // discovery, future tooltips and the dataset AI tools. Resolved like the
    // label beside it; absent when the dataset declares none.
    const dimDescription = resolveI18nLabel(d.description, REGISTRY_LOCALE);
    if (dimDescription !== undefined) dim.description = dimDescription;
    if (dim.type === 'time') {
      dim.granularities = d.dateGranularity
        ? [d.dateGranularity]
        : ['day', 'week', 'month', 'quarter', 'year'];
    }
    dimensions[d.name] = dim;
  }

  // Compile measures (non-derived → Cube metrics; derived → sidecar).
  const measures: Record<string, Metric> = {};
  const derived: DerivedMeasureSpec[] = [];
  const measureFilters: Record<string, FilterCondition> = {};
  const durations: Record<string, DurationMeasureSpec> = {};
  // No prototype: a measure may be named `constructor`, and these are read by name.
  const balances: Record<string, BalanceMeasureSpec> = Object.create(null);
  const reversedSigns: Record<string, true> = Object.create(null);

  for (const m of dataset.measures) {
    if (m.derived) {
      derived.push({ name: m.name, op: m.derived.op, of: m.derived.of });
      continue;
    }
    // [#25778] A duration measure reads two columns, which no cube metric can
    // carry: it goes to the dataset-scope sidecar and NOT into
    // `cube.measures`, so any reader that does not know it refuses it rather
    // than aggregating one of its columns (see `DatasetScope.measureDurations`).
    // Its scoped `filter` rides the ordinary channel.
    if (m.duration) {
      durations[m.name] = compileDurationMeasure(
        dataset.name,
        dataset.object,
        m as DatasetMeasure & { duration: NonNullable<DatasetMeasure['duration']> },
        options?.declaredValueShape,
      );
      if (m.filter) measureFilters[m.name] = m.filter;
      continue;
    }
    if (m.field) assertDeclared(m.field, 'measure', m.name);
    // [#16737 / #16099] …and the aggregate ITSELF must be one the field's
    // declared type can carry. Placed after the join-declaration check so a
    // dotted field is refused for the reason it is actually wrong (an
    // undeclared relationship) before this gate stands down on it.
    assertAggregateFieldTypeCompatible(dataset.name, dataset.object, m, options?.declaredValueShape);
    // Filed under its name (`measures[m.name]` below), with no inner copy —
    // the same #20300 retirement as the dimension's.
    const metric: Metric = {
      // [#6761] Same as the dimension label above — see {@link REGISTRY_LOCALE}.
      label: resolveI18nLabel(m.label, REGISTRY_LOCALE) ?? m.name,
      type: aggregateToMetricType(m),
      // `count` with no field aggregates over rows (*).
      sql: m.field ?? '*',
    };
    if (typeof m.format === 'string') metric.format = m.format;
    // [ADR-0149 D1/M1] Same as the dimension's description above.
    const metricDescription = resolveI18nLabel(m.description, REGISTRY_LOCALE);
    if (metricDescription !== undefined) metric.description = metricDescription;
    measures[m.name] = metric;
    if (m.filter) measureFilters[m.name] = m.filter;
    if (m.balance) balances[m.name] = compileBalance(dataset, m.name, m.balance);
    if (m.reverseSign) reversedSigns[m.name] = true;
  }

  // [ADR-0144, M0-3] A measure `currency` over a record-mode amount, and a
  // derived measure combining one with another currency, are refused HERE: both
  // are properties of the document, decidable from metadata before any query runs.
  assertMeasureCurrenciesCoherent(dataset, options?.declaredCurrency);
  // [ADR-0144 "At build", ADR-0158 U7 R1] …and a raw measure over a record-mode
  // amount or quantity that no declared dimension can group, and a derived sum
  // across units: declared aggregates are judged where they are declared.
  const pathObject = (path: string): string | undefined => objectOfPath.get(path);
  assertRecordModeMeasuresGroupable(dataset, options?.declaredCurrency, options?.declaredRecordUnit, pathObject);
  assertDerivedMeasureUnitsCoherent(dataset, options?.declaredRecordUnit, pathObject);

  const cube: Cube = {
    name: dataset.name,
    // [#6761] The cube's own display title, same rule. `Cube.title` is optional
    // in the schema, but an absent dataset label already produced the machine
    // name here and that is not what this card changes — only the map case moves.
    title: resolveI18nLabel(dataset.label, REGISTRY_LOCALE) ?? dataset.name,
    sql: dataset.object,
    measures,
    dimensions,
    // Visible: `queryDataset` runs the selection through `DatasetExecutor`,
    // which reaches this cube by name through `AnalyticsService.query()` — the
    // door that refuses a hidden cube (`cube-visibility.ts`).
    public: true,
  };
  if (Object.keys(joins).length > 0) cube.joins = joins;

  return {
    cube,
    allowedRelationships,
    derived,
    filter: dataset.filter,
    measureFilters,
    durations,
    balances,
    reversedSigns,
  };
}
