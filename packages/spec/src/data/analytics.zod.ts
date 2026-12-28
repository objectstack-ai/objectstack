// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { ROUTER_ADDRESSABLE_NAME_MESSAGE, ROUTER_ADDRESSABLE_NAME_PATTERN } from '../kernel/address-grammar';
import { FilterConditionSchema } from './filter.zod';
import { DATE_RANGE_PRESETS } from './date-range-presets';
import { DateGranularity } from './query.zod';

/**
 * @module data/analytics
 *
 * Analytics/Semantic Layer Protocol
 *
 * Defines the "Business Logic" for data analysis.
 * Inspired by Cube.dev, LookML, and dbt MetricFlow.
 * 
 * This layer decouples the "Physical Data" (Tables/Columns) from the 
 * "Business Data" (Metrics/Dimensions).
 */

import { lazySchema } from '../shared/lazy-schema';
import { strictObject } from '../shared/strict-object';
import { isValueDomainMember } from '../shared/value-domain-membership';
import { enumWithRetiredValues, retiredKey } from '../shared/retired-key';
import {
  ANALYTICS_BASE_COLUMN,
  ANALYTICS_COLUMN_PATH,
  ANALYTICS_COLUMN_REFERENCE,
  rowWildcardOutsideCount,
  rowWildcardOutsideCountRefusal,
} from './analytics-column-reference';
import { MetadataProtectionFields } from '../kernel/metadata-protection.zod';

// ── Retired metric types (ADR-0049 enforce-or-remove) ───────────────────────
//
// #21000. `number`, `string` and `boolean` declared "a custom SQL expression
// returning a number / string / boolean": the measure's `sql` WAS the whole
// computation, and the type only named what it returned. Ruling D on #20943
// made a cube member's `sql` a column reference (`CUBE_MEMBER_SQL` below), so
// the three were left with nothing to declare. Measured through
// `AnalyticsService` on both strategies before this retirement, with a column
// `sql`: the raw-SQL path emitted the column UNAGGREGATED
// (`SELECT status AS "status", amount AS "m" … GROUP BY status` — a bare
// column in a grouped statement, by SQL's own rules an error on PostgreSQL and
// an arbitrary row's value on SQLite), and the ObjectQL path refused the
// measure.
//
// A VALUE-level retirement (`enumWithRetiredValues`, shared/retired-key.ts):
// the members left the enum, so `tsc` refuses them, and the parse answers each
// with the prescription below instead of zod's anonymous enum message. No D2
// conversion — no rewrite can say which aggregate the author meant — so the
// D3 entry `cube-metric-expression-types-retired` carries that judgement. A
// stored cube carrying one is REFUSED, never stood down: every door that
// parses a cube refuses it here, and both analytics strategies refuse a cube
// that reached them unparsed with this same text, read off this enum.
//
// Module-private and written with `//`, never `/** */`: prose an enum's error
// map consumes, not documented surface — an export with no reader is a
// published surface the next narrowing must keep.
const METRIC_TYPE_EXPRESSION_FIX =
  'Name the aggregate the measure means — `sum`, `avg`, `min` or `max` over the column, `count` '
  + '(over `\'*\'` for a row count, or over a column for its non-null values), or `count_distinct`. '
  + 'A value computed per row has no expression form in the cube layer: keep it as a field of the '
  + 'object (a stored or formula field) and aggregate that field here; a ratio or other value '
  + 'derived from measures is `derived: { op, of: [...] }` on an ADR-0021 dataset.';

const metricTypeExpressionRetired = (member: 'number' | 'string' | 'boolean') =>
  `\`${member}\` was removed from \`AggregationMetricType\` (a cube measure's \`measures.<metric>.type\`) `
  + 'in @objectstack/spec 17.7.0 (ADR-0049 enforce-or-remove) — it declared a custom SQL expression '
  + `returning a ${member}, and a measure's \`sql\` is a column reference, so the type had nothing left `
  + 'to compute: the raw-SQL path returned the column unaggregated and the ObjectQL path refused the '
  + `measure. ${METRIC_TYPE_EXPRESSION_FIX}`;

/**
 * Aggregation Metric Type
 *
 * The aggregate a cube measure applies to its column: the six aggregation
 * functions, the same six an ADR-0021 dataset measure's `aggregate` names.
 * The custom-SQL-expression members `number`, `string` and `boolean` were
 * retired (ADR-0049) — a measure's `sql` is a column reference, so they had
 * nothing left to compute — and are answered at parse with their prescription.
 */
export const AggregationMetricType = enumWithRetiredValues(
  ['count', 'sum', 'avg', 'min', 'max', 'count_distinct'],
  {
    number: metricTypeExpressionRetired('number'),
    string: metricTypeExpressionRetired('string'),
    boolean: metricTypeExpressionRetired('boolean'),
  },
);
export type AggregationMetricType = z.input<typeof AggregationMetricType>;

/**
 * Dimension Type
 * The nature of the grouping field.
 */
export const DimensionType = z.enum([
  'string', 
  'number', 
  'boolean', 
  'time', 
  'geo'
]);
export type DimensionType = z.input<typeof DimensionType>;

/**
 * The three sub-day names this enum declared through @objectstack/spec 17.4.0;
 * 17.5.0 removed them (#17296).
 *
 * They were never a capability any backend could offer, and not because the
 * backends lag the contract — the rest of the contract never declared them:
 *
 * - `DateGranularity` (`data/query.zod.ts`), the vocabulary a `groupBy` entry
 *   and every driver's bucket expression are typed by, declares five;
 * - `@objectstack/core`'s `BUCKET_GRANULARITIES` — the canonical bucket-KEY
 *   vocabulary, an OUTPUT contract a drill-down crosses — labels the same five
 *   and has no key shape for a sub-day bucket;
 * - `DriverCapabilitiesSchema.supports.queryDateGranularity`, the mechanism a
 *   backend uses to say which granularities it buckets NATIVELY, is a
 *   `z.record(DateGranularity, boolean)`: `{ day, week, month, quarter, year }`
 *   parses and the same record plus `hour` raises `unrecognized_keys`. So a
 *   driver could not have advertised sub-day support even if it had one.
 *
 * That last point is what decides this as a RETIREMENT rather than a capability
 * gap. A declared value one backend cannot serve is a gap, and the contract
 * already has a place to say so. A declared value NO backend can even claim is
 * a declaration with no counterpart anywhere in the contract that carries it.
 *
 * Measured on the shipped faces before the narrowing: `driver-memory`'s
 * analytics face answered `NOT_IMPLEMENTED` / 501, `driver-mongodb`'s bucket
 * builder answered `NOT_IMPLEMENTED` / 501, and the engine's in-memory
 * aggregation — the fallback every SQL/ObjectQL analytics query with a
 * granularity lands on, since `NativeSQLStrategy` declines on a granularity —
 * answered 200 with one group per distinct timestamp, the raw instant echoed
 * back as its own bucket label. Two honest refusals and one silently wrong
 * answer, and no third behaviour.
 *
 * ⚠️ Retiring them does NOT retire sub-day analytics as an idea. Offering it
 * means widening `DateGranularity`, the `queryDateGranularity` record, the
 * canonical key vocabulary and every driver's bucket expression together —
 * new capability, decided as such, rather than a name that parses here and
 * resolves nowhere.
 */
export const RETIRED_SUB_DAY_INTERVALS = ['second', 'minute', 'hour'] as const;

/**
 * The refusal a value outside {@link TimeUpdateInterval} is answered with.
 *
 * Two populations, one function, because they are not the same mistake and the
 * author's next action differs — the separation `driver-memory`'s own
 * `unsupportedTimeGranularityError` draws at its own door, and the one
 * {@link analyticsDateRangeRefusalMessage} draws for this entry's sibling key:
 *
 * - a RETIRED sub-day name is a value this enum used to declare, so the
 *   prescription is the retirement — what replaced it and the migrate line;
 * - anything else was never declared, so the prescription is the vocabulary.
 *
 * **Module-private**, which is the shape this kind of retirement takes:
 * `hook-body.zod.ts`'s `CRYPTO_HASH_RETIRED` is the matching precedent — a
 * prescription an enum's own error map consumes and nothing else does. The
 * sibling {@link analyticsDateRangeRefusalMessage} is exported because a
 * cross-file pin asserts `toBe(...)` against it, so the export IS the single
 * source of that expected string; this one has no such consumer, and
 * `driver-memory`'s door deliberately words its own sentence for its own
 * surface rather than re-emitting this one. An export with no reader is a
 * published surface the next narrowing has to keep.
 */
function timeUpdateIntervalRefusalMessage(input: unknown): string {
  const received = typeof input === 'string' ? `'${input}'` : JSON.stringify(input) ?? String(input);
  const declared = DateGranularity.options.join(', ');
  if (typeof input === 'string' && (RETIRED_SUB_DAY_INTERVALS as readonly string[]).includes(input)) {
    return (
      `Time interval ${received} was removed in @objectstack/spec 17.5.0 (ADR-0049 enforce-or-remove). `
      + 'No backend ever bucketed it and none could advertise it: the canonical bucket-key '
      + 'vocabulary and `supports.queryDateGranularity` both stop at '
      + `${declared}, so the name resolved to a refusal or to one group per distinct timestamp. `
      + `Ask for the coarsest interval that still answers your question (${declared}), or drop `
      + 'the key and group on the raw timestamp deliberately. '
      + 'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.'
    );
  }
  return (
    `Time interval ${received} is not declared — the declared intervals are ${declared}. `
    + 'They are `DateGranularity`, the one vocabulary the drivers, the engine and the canonical '
    + 'bucket keys all share; this enum no longer carries a second, wider copy of it.'
  );
}

/**
 * Time Interval for Time Dimensions.
 *
 * **Derived from `DateGranularity`, never restated.** The two were separate
 * literal lists until #17296, and they disagreed by three members for as long
 * as both existed — the drift this file's own `granularity`/`granularities`
 * alias note warns about, one layer up. The members now come from the single
 * source; what this enum adds is the refusal text, because the value arrives
 * here from an analytics request body and an author needs the analytics
 * prescription rather than a bare enum error.
 */
export const TimeUpdateInterval = z.enum(
  DateGranularity.options,
  { error: (issue) => timeUpdateIntervalRefusalMessage(issue.input) },
);
export type TimeUpdateInterval = z.input<typeof TimeUpdateInterval>;

/**
 * The inner `name` a cube member used to REQUIRE — RETIRED (#20300, ADR-0049
 * enforce-or-remove; triage verdict RETIRE by the maintainer's criterion for
 * declared-but-unenforced families: Cube.dev and LookML key a member by its
 * declared name, with no second inner name that can disagree).
 *
 * `measures` and `dimensions` are RECORDS, and the record key was always the
 * member's identity: `AnalyticsService#getMeta` and the in-memory driver
 * publish every member as `${cube.name}.${key}`,
 * `NativeSQLStrategy#lookupMember` and the in-memory driver's
 * `resolveMeasure` / `resolveDimension` index the bag by key, and a query names
 * the member that way. Measured before removal with a lit control: zero reads
 * of a member's inner `name` in non-test source, against four reads of the
 * neighbouring `measure.label` / `dimension.label` in the same two `getMeta`
 * projections. So the key was a REQUIRED second copy of the identity that
 * nothing read — and one that disagreed with its key was inert (the in-memory
 * driver's own fixtures authored `totalAmount: { name: 'total_amount' }` and
 * queried `orders.totalAmount`).
 *
 * A `retiredKey()` tombstone rather than a bare deletion, although the member
 * shapes are `strictObject`s (the `action.aria` precedent): a bare delete is
 * loud only as a generic unrecognized-key report, which cannot carry the
 * prescription, and the tombstone also types the key `never` so a typed
 * authoring site fails `tsc` first. Stored and built cubes carry the key —
 * it was REQUIRED — so the ADR-0087 D2 conversion
 * `cube-member-inner-name-removed` strips it at every rehydration seam, and the
 * D3 entry `cube-member-inner-name-retired` carries the judgement a disagreeing
 * value still owes its author.
 */
const CUBE_MEMBER_NAME_MIGRATE =
  'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.';

const cubeMemberNameRemoved = (qualifiedKey: string, bag: 'measures' | 'dimensions', member: string) =>
  `\`${qualifiedKey}\` was removed in @objectstack/spec 17.5.0 (ADR-0049 enforce-or-remove) — `
  + `it never had an effect: the record key is the ${member}'s name. Every consumer resolves a ${member} `
  + `by its key in \`${bag}\` (\`GET /analytics/meta\` publishes it as \`<cube>.<key>\`, and a query names it `
  + 'that way), so the inner `name` was a second copy of the identity that nothing read, and one that '
  + 'disagreed with its key was silently ignored. Delete the key. To rename a '
  + `${member}, rename its key in \`${bag}\` — and every query, dashboard and report that names `
  + `\`<cube>.<key>\`. ${CUBE_MEMBER_NAME_MIGRATE}`;

const CUBE_METRIC_NAME_REMOVED = cubeMemberNameRemoved('measures.<metric>.name', 'measures', 'metric');
const CUBE_DIMENSION_NAME_REMOVED = cubeMemberNameRemoved('dimensions.<dimension>.name', 'dimensions', 'dimension');

/**
 * A cube member's `sql` is a COLUMN REFERENCE, never a SQL expression — the
 * expression half RETIRED (#20943, maintainer ruling D on 2026-09-30: ADR-0021's
 * "zero raw SQL / zero raw expressions" carried from the dataset layer down to
 * the cube members it compiles to; ADR-0049 enforce-or-remove).
 *
 * Admitted, on a measure and a dimension alike, and parsed byte-identically to
 * before — the accept set the ruling's execution parameters name:
 * - a column of the cube's object — `amount`;
 * - a relationship path of bare identifiers ending in one — `account.amount`,
 *   `account.owner.region` — the chain
 *   `NativeSQLStrategy#qualifyAndRegisterJoin` lowers into its LEFT JOINs;
 * - the row wildcard `'*'`, the form a `count` measure uses — and, since
 *   #21409, ONLY there: a dimension's `sql` takes
 *   {@link ANALYTICS_COLUMN_PATH}, the same path without the wildcard arm
 *   (no aggregate consumes it on a dimension), and a measure's `sql` admits it
 *   under `type: 'count'` alone, by the one predicate
 *   {@link rowWildcardOutsideCount} — see `./analytics-column-reference.ts`,
 *   which states both halves and their measurements.
 *
 * The identifier half of {@link CUBE_MEMBER_SQL} is the pattern the readers
 * already use to tell a column path from an expression — `IDENTIFIER_PATH` in
 * `native-sql-strategy.ts`, and the field-level read gate's bare-identifier /
 * identifier-path pair in `analytics-service.ts` — so the contract now admits
 * exactly the values those readers resolve to fields (and `'*'`, which reads
 * no field value). It is a `.regex()`, not a refinement, so the published JSON
 * Schema carries the same rule as a `pattern`: a document validated against
 * `json-schema/**` is judged as the parse judges it.
 *
 * The pattern itself is declared ONCE, in `./analytics-column-reference.ts`
 * ({@link ANALYTICS_COLUMN_REFERENCE}), and this binding is that one `RegExp`:
 * the dataset layer's `field` — which the dataset compiler copies into a cube
 * member's `sql` verbatim — takes the same accept set from the same module
 * (#21220), so the two slots cannot drift apart.
 *
 * Refused at parse: everything else — `CASE WHEN …`, `SUM(…) / COUNT(*)`, a
 * quoted identifier, a `$`-prefixed spelling, an empty string. Such a value
 * names no single field, so no platform check could judge which fields it
 * reads, and the two strategies never agreed on it: the raw-SQL path emitted
 * it verbatim, while `ObjectQLStrategy#resolveMeasureAggregation` refused only
 * the `number` / `string` / `boolean` metric types (retired since, #21000 —
 * see `AggregationMetricType`) and forwards an expression under an aggregate
 * type as a field name, which fails downstream.
 * A derived value has a declared home the platform CAN judge — an ADR-0021
 * dataset, where a conditional count or sum is a measure with its own
 * structured `filter`, and a ratio / sum / difference / product of measures is
 * `derived: { op, of: [...] }` over measures named in the same dataset.
 *
 * No D2 conversion, deliberately: an expression has no mechanical rewrite — it
 * moves to another metadata type (`dataset`), and a ratio's value may change
 * scale on the way (a `derived` ratio is a 0–1 fraction). The D3 entry
 * `cube-member-sql-expression-retired` carries what the upgrader still owes.
 * The runtime's expression branches (the gate's stand-down, the raw-SQL
 * verbatim emit) are left as they are here; they become unreachable for any
 * cube that met this parse, and their deletion is the services lane's
 * follow-up, not this schema's.
 */
const CUBE_MEMBER_SQL = ANALYTICS_COLUMN_REFERENCE;

const CUBE_MEMBER_SQL_RETIRED =
  'A SQL expression there was retired in @objectstack/spec 17 (ADR-0021 zero raw expressions; '
  + 'ADR-0049 enforce-or-remove) — an expression names no single field, so no platform check can '
  + 'judge which fields it reads, and the two analytics strategies never agreed on it: one ran it '
  + 'verbatim, the other refused it.';

const CUBE_METRIC_SQL_EXPRESSION_REFUSED =
  '`measures.<metric>.sql` is a column reference: a field of the cube\'s object (`amount`), a '
  + 'relationship path ending in one (`account.amount`), or `\'*\'` for a count. '
  + `${CUBE_MEMBER_SQL_RETIRED} Name the column the measure aggregates, or declare the derived `
  + 'value on an ADR-0021 dataset, where the platform judges every field it reads: a conditional '
  + 'count or sum is a dataset measure with its own structured `filter` '
  + '(`{ name: \'done_count\', aggregate: \'count\', filter: { status: \'done\' } }`), and a ratio, '
  + 'sum, difference or product of measures is `derived: { op, of: [...] }` over measures named in '
  + 'the same dataset (`{ name: \'done_rate\', derived: { op: \'ratio\', of: [\'done_count\', '
  + '\'task_count\'] }, format: \'0.0%\' }` — a 0–1 fraction, which the `%` pattern displays as a '
  + 'percentage).';

const CUBE_DIMENSION_SQL_EXPRESSION_REFUSED =
  '`dimensions.<dimension>.sql` is a column reference: a field of the cube\'s object (`status`) '
  + `or a relationship path ending in one (\`account.industry\`). ${CUBE_MEMBER_SQL_RETIRED} `
  + 'Group by the column itself. `\'*\'` is no dimension: it names every column at once, which is '
  + 'not an axis — to count rows, declare a `count` measure (`type: \'count\'`, `sql: \'*\'`). '
  + 'A bucket computed over a column\'s values (a CASE over them) '
  + 'has no expression form in the cube layer or the dataset layer: keep the bucket as a field '
  + 'of the object, and name that field here or in an ADR-0021 dataset dimension\'s `field`.';

/**
 * Metric Schema
 * A quantitative measurement (e.g., "Total Revenue", "Average Order Value").
 *
 * Strict as of #4001 batch D: the cube family is a real authoring surface —
 * `defineCube()` parses an author literal and `defineStack({ analyticsCubes })`
 * carries every cube through `StackSchema.parse` (BFS from the 26 metadata-type
 * roots + `ObjectStackSchema` resolves the whole family reachable, with
 * `ObjectSchema` as positive control and a fresh uncarried shape as negative
 * control in the same run).
 *
 * A metric carries no name of its own: its key in the cube's `measures` record
 * IS its name (the inner `name` was retired, see
 * {@link CUBE_METRIC_NAME_REMOVED}).
 */
export const MetricSchema = lazySchema(() => strictObject(
  {
    surface: 'this metric',
    history: 'Until this shape was closed, an undeclared metric key was silently dropped — the cube '
      + 'registered and the metric computed as if the key had never been written.',
    // `title` is CORRECT one level up (`CubeSchema.title`); a metric spells it `label`.
    aliases: { title: 'label' },
    guidance: {
      // REMOVED (#10414, ADR-0049 enforce-or-remove): `filters` was a declared
      // per-metric raw-SQL filter (`filters: [{ sql }]`) with ZERO consumers —
      // both SQL strategies aggregate `sql` and never read it, so a
      // hand-authored condition parsed, registered, and silently returned the
      // UNFILTERED aggregate under the author's metric name (the #10298 shape,
      // one level up). What actually filters: the query's `where`, or an
      // ADR-0021 dataset measure's structured `filter` (#10411). A third
      // channel this text used to name — folding the condition into the
      // metric's own `sql` expression — went with #20943: a member's `sql` is
      // a column reference (see `CUBE_MEMBER_SQL`). The nested
      // `strictObject` the key carried (closed by #4001 batch D) is gone with
      // it — strictness on a shape nothing reads was fake compliance either way.
      filters:
        '`measures.<metric>.filters` was removed in @objectstack/spec 17 (ADR-0049) — '
        + 'it never had an effect: no strategy read it (NativeSQLStrategy and ObjectQLStrategy '
        + 'both aggregate the metric\'s `sql` and ignore `filters`), so an authored '
        + '`filters: [{ sql: … }]` parsed clean and the query returned the UNFILTERED aggregate. '
        + 'Delete the key. To filter what a metric measures: filter at query time with `where` '
        + '(canonical Query DSL FilterCondition), or declare the measure on an ADR-0021 dataset, whose '
        + 'measure takes a structured `filter` — a metric\'s own `sql` is a column reference and '
        + 'carries no condition. '
        + 'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.',
    },
  },
  {
    // `name` REMOVED (#20300, ADR-0049 enforce-or-remove) — the record key in
    // `measures` is the metric's name. See the module-level note above
    // `CUBE_METRIC_NAME_REMOVED`.
    name: retiredKey(CUBE_METRIC_NAME_REMOVED),
    label: z.string().describe('Human readable label'),
    description: z.string().optional(),

    type: AggregationMetricType,

    /**
     * The column the measure aggregates — a field of the cube's object, a
     * relationship path ending in one, or `'*'` for a count. A SQL expression
     * is refused at parse (#20943, ruling D; see `CUBE_MEMBER_SQL`): a derived
     * value is declared on an ADR-0021 dataset instead. `'*'` under any `type`
     * but `count` is refused by the schema's refinement below (#21409).
     */
    sql: z.string().regex(CUBE_MEMBER_SQL, { error: () => CUBE_METRIC_SQL_EXPRESSION_REFUSED }).describe(
      'Column reference: a field of the cube\'s object ("amount"), a relationship path ending in one '
      + '("account.amount"), or "*" for a count. Never a SQL expression: a derived value is '
      + 'declared on an ADR-0021 dataset (a measure-scoped filter, or derived: { op, of }).',
    ),

    // `filters` was REMOVED here (#10414) — see the `guidance` entry above for
    // the full story and the replacement channels. The raw-SQL fragment shape
    // (`[{ sql: string }]`) also ran against the platform's structured
    // `FilterCondition` direction: a raw fragment cannot be parameterized,
    // re-targeted per driver dialect, or walked by the lint rules
    // (`packages/lint/src/filter-walk.ts` deliberately never enumerated it).

    /**
     * Display format for this measure's result column. The analytics service
     * relays it as `fields[].format` on `POST /analytics/query` results, the
     * slot the dataset door fills from a dataset measure's own `format`, so its
     * vocabulary is that slot's: a numeral pattern. The `GET /analytics/meta`
     * projection publishes it on the measure too.
     */
    format: z.string().optional().describe(
      'Display format for this measure\'s result column: a numeral pattern such as "$0,0.00" or "0.0%". '
      + 'Decimals in brackets show only when the number has them: "0,0.[00]" draws none to two. '
      + 'Relayed verbatim as fields[].format on POST /analytics/query results, and on the measure by GET /analytics/meta.',
    ),
  },
).superRefine((metric, ctx) => {
  // [#21409] `'*'` is the row wildcard a `count` aggregates (`COUNT(*)`), and
  // only a `count` consumes it: under any other `type` it names no column, and
  // the strategies emitted `SUM(*)` / `AVG(*)` / … verbatim, which the database
  // refused. Cross-field (the `sql` and the `type` beside it), so a refinement
  // — declared as a dropped-refinement site, since no JSON-Schema keyword
  // carries it. The rule is the ONE predicate both measure schemas share
  // (`./analytics-column-reference.ts`); the dataset measure calls the same one.
  if (rowWildcardOutsideCount(metric.sql, metric.type)) {
    ctx.addIssue({
      code: 'custom',
      path: ['sql'],
      message: rowWildcardOutsideCountRefusal('measures.<metric>.sql', 'type', metric.type),
    });
  }
}));

/**
 * Dimension Schema
 * A categorical attribute to group by (e.g., "Product Category", "Order Date").
 *
 * Strict as of #4001 batch D — same doors as {@link MetricSchema}.
 *
 * A dimension carries no name of its own: its key in the cube's `dimensions`
 * record IS its name (the inner `name` was retired, see
 * {@link CUBE_DIMENSION_NAME_REMOVED}).
 */
export const DimensionSchema = lazySchema(() => strictObject(
  {
    surface: 'this dimension',
    history: 'Until this shape was closed, an undeclared dimension key was silently dropped.',
    aliases: {
      // `title` is CORRECT one level up (`CubeSchema.title`); a dimension spells it `label`.
      title: 'label',
      // The singular names ONE granularity; this key declares the SUPPORTED list.
      granularity: 'granularities',
    },
  },
  {
    // `name` REMOVED (#20300, ADR-0049 enforce-or-remove) — the record key in
    // `dimensions` is the dimension's name. See the module-level note above
    // `CUBE_METRIC_NAME_REMOVED`.
    name: retiredKey(CUBE_DIMENSION_NAME_REMOVED),
    label: z.string().describe('Human readable label'),
    description: z.string().optional(),

    type: DimensionType,

    /**
     * The column the dimension groups by — a field of the cube's object, or a
     * relationship path ending in one. A SQL expression is refused at parse
     * (#20943, ruling D; see `CUBE_MEMBER_SQL`), and so is the row wildcard
     * `'*'` (#21409): no aggregate consumes it on a dimension, so the slot
     * takes {@link ANALYTICS_COLUMN_PATH} — the measure's path without the
     * wildcard arm, the pattern a dataset dimension's `field` already takes.
     */
    sql: z.string().regex(ANALYTICS_COLUMN_PATH, { error: () => CUBE_DIMENSION_SQL_EXPRESSION_REFUSED }).describe(
      'Column reference: a field of the cube\'s object ("status") or a relationship path ending in one '
      + '("account.industry"). Never a SQL expression.',
    ),

    /**
     * For a time dimension: the intervals it is bucketed at. A SINGLE interval
     * is the dimension's default bucket — a query that groups by it without
     * stating a granularity is bucketed at that interval, on
     * `POST /analytics/query` and `POST /analytics/sql` alike, the reading a
     * compiled dataset's `dateGranularity` gets. Two or more state no default.
     * A granularity the query states always wins, listed or not.
     */
    granularities: z.array(TimeUpdateInterval).optional().describe(
      'For a time dimension. A single interval is its default bucket: a query that groups by this dimension '
      + 'without stating a granularity is bucketed at it. Two or more intervals state no default. A granularity '
      + 'the query states always wins, listed or not.',
    ),
  },
));

/**
 * The ON clause a cube join used to let an author write, and the cardinality it
 * used to let them declare. Both were REMOVED (#18612, ADR-0049
 * enforce-or-remove); the prescriptions are `guidance` entries on
 * {@link CubeJoinSchema}, shared with the `on` spelling that used to be an alias
 * for `sql`.
 *
 * The derivation they point at is not a plan — it is what both strategies have
 * always done:
 * `packages/services/service-analytics/src/strategies/native-sql-strategy.ts#qualifyAndRegisterJoin`
 * emits `LEFT JOIN <name> <alias> ON "<parent>"."<segment>" = "<alias>"."id"` from the
 * dotted member path alone, and
 * `packages/services/service-analytics/src/strategies/objectql-strategy.ts#isCrossObjectField`
 * resolves the join through `cube.joins?.[alias]?.name` and lowers it to a
 * relationship traversal with no ON clause at all.
 */
const CUBE_JOIN_DERIVED_ON =
  'A cube join has no authorable ON clause: it is DERIVED from the declared relationship '
  + 'between the two cubes\' objects, as a foreign-key equality. `joins.<alias>.name` names the '
  + 'joined object and is the whole of the contract.';

const CUBE_JOIN_MIGRATE =
  'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.';

const CUBE_JOIN_SQL_REMOVED =
  '`joins.<alias>.sql` was removed in @objectstack/spec 17 (ADR-0049 enforce-or-remove) — it '
  + 'never had an effect, and the absence of effect was not visible: both strategies SYNTHESISE '
  + 'the ON clause and neither ever read this key, so an authored join condition was silently '
  + 'REPLACED by a foreign-key equality and the aggregate came back under a 200, joined on '
  + 'something the author had not asked for. Delete the key. '
  + CUBE_JOIN_DERIVED_ON + ' ' + CUBE_JOIN_MIGRATE;

const CUBE_JOIN_RELATIONSHIP_REMOVED =
  '`joins.<alias>.relationship` was removed in @objectstack/spec 17 (ADR-0049 enforce-or-remove) '
  + '— it never had an effect: nothing dispatched on the cardinality, so `one_to_many` parsed, '
  + 'changed no SQL, and the aggregate silently kept the many-to-one arithmetic. Delete the key. '
  + CUBE_JOIN_DERIVED_ON + ' ' + CUBE_JOIN_MIGRATE;

const CUBE_JOIN_ON_REMOVED =
  '`joins.<alias>.on` is not a cube-join key, and `sql` — the key it used to be the curated '
  + 'near-miss for — was itself removed in @objectstack/spec 17 (ADR-0049 enforce-or-remove). '
  + 'Delete the key. ' + CUBE_JOIN_DERIVED_ON + ' ' + CUBE_JOIN_MIGRATE;

/**
 * Join Schema
 * Declares that this cube can reach another cube's object, and under which alias.
 *
 * The ON clause is **derived**, never authored: the runtime builds a foreign-key
 * equality from the declared relationship between the two cubes' objects. That is
 * why `name` is the whole shape — see {@link CUBE_JOIN_DERIVED_ON}.
 *
 * Strict as of #4001 batch D — same doors as {@link MetricSchema}. Before the
 * close, a join authored with `relationshipp:` (or any near-miss) parsed clean
 * and fell back to the `many_to_one` default — a different join shape than the
 * author declared, under a successful parse. #18612 then removed `relationship`
 * and `sql` outright (ADR-0049 enforce-or-remove, maintainer-ruled batch #154):
 * the near-miss was the smaller half of the defect, because the DECLARED
 * spellings were being replaced just as silently. `MetricSchema.filters` above
 * took the same route one shape over: strict deletion plus a `guidance` entry
 * carrying the prescription, so the key leaves the walked shape entirely. That
 * is one of two routes on a `strictObject`, not the only one — the members'
 * inner `name` (#20300) is a `retiredKey()` tombstone instead, which keeps the
 * key in the walked shape and types it `never` for `tsc`.
 */
export const CubeJoinSchema = lazySchema(() => strictObject(
  {
    surface: 'this cube join',
    history: 'Until this shape was closed, an undeclared join key was silently dropped — a typo\'d '
      + '`relationship` fell back to the `many_to_one` default.',
    // No `aliases` entry for `on` any more: it pointed at `sql`, and #18612
    // removed that key. An alias naming a key the shape cannot accept is the
    // `triggerPhrase` failure `strict-object.ts` records — it answers the author
    // with a second rejection — so `on` carries its own prescription below.
    guidance: {
      sql: CUBE_JOIN_SQL_REMOVED,
      relationship: CUBE_JOIN_RELATIONSHIP_REMOVED,
      on: CUBE_JOIN_ON_REMOVED,
    },
  },
  {
    name: z.string().describe(
      'Target cube name — the object this join reaches. The ON clause is DERIVED from the '
      + 'declared relationship between the two cubes\' objects (a foreign-key equality) and is '
      + 'never authored. The KEY this join is declared under in the `joins` record is the '
      + 'FOREIGN-KEY FIELD on this cube\'s own object, not a second spelling of the object it '
      + 'reaches: the runtime emits `LEFT JOIN <name> <key> ON <base>.<key> = <key>.id` and '
      + 'resolves a member written `<key>.<field>` through that alias. A join keyed after the '
      + 'TARGET object joins on a column the base object does not have, so nothing resolves.'
    ),
  },
));

/**
 * A cube's `refreshKey` — the refresh cadence (`every`) and the data-change
 * probe (`sql`) of a pre-aggregation cache — RETIRED whole (#20637, ADR-0049
 * enforce-or-remove; maintainer ruling 5890724395, letter C).
 *
 * Measured before removal: no reader. `git grep refreshKey` over the non-test
 * sources of `packages/services`, `packages/drivers` and `packages/rest`
 * answered 0 lines, against 4 for the neighbouring `.public` in the same
 * pathspec; repo-wide the key appeared only in this schema, its generated
 * surfaces, the migration notes and one author (`examples/app-showcase`,
 * `every: '1 hour'`). And nothing for it to key on: `service-analytics`
 * references no cache or job service — its one cache is the request-scoped
 * `packages/services/service-analytics/src/dimension-labels.ts#withLabelFetchCache`
 * — so every analytics query is computed when it is asked. `sql` was security-adjacent as well: raw SQL run on
 * a schedule, outside the read-scope machinery every other cube `sql` goes
 * through.
 *
 * The mainstream capability (a result cache keyed by cube, normalized query,
 * read scope and tenant — Cube.dev, Looker) is not lost from the plan: the
 * ruling re-declares a cadence the day such a cache exists, with its own design,
 * rather than carrying a key that does nothing until then.
 *
 * A `retiredKey()` tombstone on the `strictObject` below rather than a strict
 * deletion, so the refusal carries this prescription instead of a bare
 * unknown-key verdict and a typed authoring site fails `tsc` first (the members'
 * inner `name` precedent). The nested `strictObject` the key carried is gone
 * with it. The ADR-0087 D2 conversion `cube-refresh-key-removed` strips the
 * block wherever the chain is replayed, and the D3 entry
 * `cube-refresh-key-retired` carries what the author still owes.
 */
const CUBE_REFRESH_KEY_REMOVED =
  '`analytics_cube.refreshKey` was removed in @objectstack/spec 17 (ADR-0049 enforce-or-remove) — '
  + 'nothing read it: no analytics result is cached, so neither `every` nor `sql` ever refreshed '
  + 'anything. Delete the key; every analytics query is computed when it is asked. A refresh cadence '
  + 'is declared again when a result cache exists. '
  + 'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.';

/**
 * The key rule of a cube's two member records, `measures` and `dimensions`: a
 * member key is an identifier — letters, digits and underscores, not starting
 * with a digit (`region`, `ownerRegion`, `_sum`). The key IS the member's name:
 * it is published and queried as `<cube>.<key>` and written as a name in the
 * statements the analytics strategies generate. The pattern is the one bare
 * identifier of `./analytics-column-reference.ts` (`ANALYTICS_BASE_COLUMN`),
 * not a second spelling of it. A related field keeps a flat key over its path
 * (`owner_region` with `sql: 'owner.region'`), the shape a compiled dataset
 * dimension already has.
 *
 * Declared on the record's KEY schema, so the published JSON Schema carries it
 * as `propertyNames.pattern`; the record's `error` lifts the key schema's
 * sentence onto the `invalid_key` issue the author reads, in place of zod's bare
 * "Invalid key in record" (the flow `assignments` precedent).
 */
function cubeMemberKeyRule(kind: 'dimension' | 'measure'): string {
  return `A cube ${kind} key must be an identifier: letters, digits and underscores, not starting with a digit.`;
}

function cubeMemberRecord<T extends z.ZodType>(kind: 'dimension' | 'measure', member: T) {
  const rule = cubeMemberKeyRule(kind);
  return z.record(z.string().regex(ANALYTICS_BASE_COLUMN, { message: rule }), member, {
    error: (issue) => (issue.code === 'invalid_key' ? rule : undefined),
  });
}

/**
 * Cube Schema
 * A logical data model representing a business entity or process for analysis.
 * Maps physical tables to business metrics and dimensions.
 *
 * Strict as of #4001 batch D. Doors, measured: `defineCube()` (the factory the
 * showcase example authors through) and `defineStack({ analyticsCubes })` /
 * artifact ingest, both of which parse `StackSchema` → `analyticsCubes[]`.
 *
 * [commit 2306a765c] This docblock used to say the ADR-0010 protection envelope is
 * deliberately NOT declared here, on the premise that `analytics_cube`
 * resolves no `getMetadataTypeSchema` entry (so `saveMetaItem` never 422s
 * it). Commit 2306a765c retired that premise: `analytics_cube` is now bound in
 * `UNREGISTERED_KIND_SCHEMAS`, so `PUT /meta/analytics_cube/:name` parses a
 * body through THIS schema — and the `getMetaItemLayered` → `saveMetaItem`
 * round-trip carries the `applyProtection` stamp. The shape is `.strict()`,
 * so without the envelope spread below the new 422 would fire at the
 * runtime's own stamp instead of at malformed author input. The other two
 * observations stand: `CubeRegistry.register` takes typed objects without a
 * parse, and artifact ingest parses the compiled definition BEFORE
 * `applyProtection` stamps `_packageId`/`_provenance` at registration.
 */
export const CubeSchema = lazySchema(() => strictObject(
  {
    surface: 'this cube',
    history: 'Until this shape was closed, an undeclared cube key was silently dropped — the cube '
      + 'registered without it and the analytics service served whatever remained.',
    aliases: {
      // `label` is the metric/dimension spelling; the cube itself uses `title`.
      label: 'title',
      // `sql` doubles as the base table name ("Base SQL statement or Table Name").
      table: 'sql',
      sqlTable: 'sql',
    },
  },
  {
    name: z.string().regex(ROUTER_ADDRESSABLE_NAME_PATTERN, { message: ROUTER_ADDRESSABLE_NAME_MESSAGE }).describe('Cube name (snake_case)'),
    title: z.string().optional(),
    description: z.string().optional(),

    /** Physical Data Source */
    sql: z.string().describe('Base SQL statement or Table Name'),

    /** Semantic Definitions */
    measures: cubeMemberRecord('measure', MetricSchema).describe(
      'Quantitative metrics, keyed by metric name: the record key IS the metric\'s name, published and '
      + 'queried as `<cube>.<key>`. A metric declares no inner `name`. A key is an identifier: letters, '
      + 'digits and underscores, not starting with a digit.',
    ),
    dimensions: cubeMemberRecord('dimension', DimensionSchema).describe(
      'Qualitative attributes, keyed by dimension name: the record key IS the dimension\'s name, published '
      + 'and queried as `<cube>.<key>`. A dimension declares no inner `name`. A key is an identifier: '
      + 'letters, digits and underscores, not starting with a digit.',
    ),

    /** Relationships */
    joins: z.record(z.string(), CubeJoinSchema).optional(),

    // `refreshKey` REMOVED (#20637, ADR-0049 enforce-or-remove) — `every` and
    // `sql` with it. No analytics result is cached, so nothing read either. See
    // the note above `CUBE_REFRESH_KEY_REMOVED`.
    refreshKey: retiredKey(CUBE_REFRESH_KEY_REMOVED),

    /**
     * Visibility on the analytics API (the Cube.dev `public` semantics).
     *
     * Defaults to VISIBLE. `false` hides the cube from discovery
     * (`GET /analytics/meta`) and refuses every query door that names it
     * (`POST /analytics/query`, `POST /analytics/sql`) with `CUBE_NOT_FOUND`.
     * It is visibility, not row security: an object's records stay governed by
     * its permissions and row-level security on every door, whether or not a
     * cube over it is hidden. Enforced by `@objectstack/service-analytics`
     * (`cube-visibility.ts`). The default was `false` while nothing read the
     * key; it moved to the mainstream default in the change that enforced it,
     * because enforcing `false` as declared would have hidden every cube.
     */
    public: z.boolean().default(true).describe(
      'Whether the analytics API exposes this cube. Default true (visible). false hides it from '
      + 'GET /analytics/meta and refuses POST /analytics/query and /analytics/sql for it '
      + '(CUBE_NOT_FOUND). Visibility only: the underlying object\'s permissions and row-level '
      + 'security still govern its records on every door.'
    ),

    // ADR-0010 — runtime protection envelope (internal — set by loader).
    // [commit 2306a765c] See the docblock above for why this spread became load-bearing
    // the day the `/meta` write door started parsing bodies with this schema.
    ...MetadataProtectionFields,
  },
));

/**
 * The bare-string arm of `timeDimensions[].dateRange` — the dashboard
 * date-range PRESET vocabulary, closed (#16041).
 *
 * Derived from {@link DATE_RANGE_PRESETS} rather than restated: that module's
 * header records the vocabulary once existed in three drifting copies, and a
 * fourth here would be the defect it was consolidated to end. `today` is the
 * vocabulary's first member, so the ruling's "presets plus `today`" IS this
 * enum. `analytics-date-range-closed-vocabulary.test.ts` pins the options
 * equal to the module's list.
 *
 * Why closed (maintainer ruling on #16041, decision batch #57, option A —
 * contract first): the arm was a bare `z.string()` whose only documented
 * example, `"Last 7 days"`, was a value no driver could parse. An unrecognised
 * spelling reached `driver-memory` as written and fell through to a
 * `[range, range]` "window" that matched EVERY `Date`-typed row (a `Date`
 * compares above a `String` under BSON cross-type ordering, so both garbage
 * bounds were satisfied) — a dashboard asking for one week silently got all
 * of history, while the SQL side read a bare string as a single ISO day.
 * Same input, opposite wrong answers, neither an error. The protocol is the
 * baseline, so the vocabulary is declared ONCE here and the drivers align to
 * it (#16322) instead of each guessing.
 */
export const AnalyticsDateRangePresetSchema = z.enum(DATE_RANGE_PRESETS);
/** The same names as {@link DateRangePreset} — declared through the schema so the alias cannot drift from it. */
export type AnalyticsDateRangePreset = z.input<typeof AnalyticsDateRangePresetSchema>;

/**
 * The `received …` clause of {@link analyticsDateRangeRefusalMessage} — what is
 * actually wrong with a value that is not a string, stated so an author can act
 * on it.
 *
 * ⚠️ Since the array arm narrowed to exactly two bounds (#17598) an array is
 * refused for its ARITY with every bound a perfectly good string, so
 * "an array with a non-string bound" — the one description this clause used to
 * carry for every array — is FALSE for `['2026-01-01']`, `[]` and
 * `[a, b, c]`. The arity and the bad bound are named separately, and neither is
 * claimed when it is not true.
 *
 * ⚠️ And the arm judges a bound's TYPE, never its VALUE (#18278), so the
 * two-bound window with an EMPTY bound passes every schema door and is refused
 * PAST it, by each face's own empty-bound check (`service-analytics`'
 * `date-range-array-arm.ts`, `driver-memory`'s `memory-analytics.ts`) — the
 * residue `analyticsDateRangeUnrecognizedError`'s header in `@objectstack/core`
 * names as `['', '']`. Its author used to read "received a two-element array",
 * the shape they had already written, with nothing said about what was wrong
 * with it. So an empty bound is named here too, and named at the bound that is
 * empty.
 */
function describeRefusedDateRange(input: unknown): string {
  if (input === null) return 'null';
  if (!Array.isArray(input)) return typeof input;
  const hasNonStringBound = input.some((bound) => typeof bound !== 'string');
  if (input.length === 2) {
    // Two bounds is the arity the contract asks for, so what is left to be
    // wrong with such an array is a BOUND — one that is not a string, or one
    // that is the empty string every face refuses past the schema door
    // (#18278). ⛔ Never "the only way such an array reaches a refusal is a
    // bound that is not a string": this clause asserted that while `['', '']`
    // was reaching it and being told only its own shape back.
    if (hasNonStringBound) return 'an array with a non-string bound';
    const [start, end] = input as [string, string];
    if (start === '' && end === '') return 'a two-element array whose bounds are both empty strings';
    if (start === '' || end === '') {
      return `a two-element array whose ${start === '' ? 'start' : 'end'} bound is an empty string`;
    }
    // Two non-empty string bounds: the shape the contract asks for, refused for
    // something this clause cannot see — an unparseable bound VALUE, say, which
    // carries its own envelope. Describing the shape is all that is true here.
    return 'a two-element array';
  }
  const arity = input.length === 0 ? 'an empty array' : `a ${input.length}-element array`;
  return hasNonStringBound
    ? `${arity} with a non-string bound, not the two bounds [start, end]`
    : `${arity}, not the two bounds [start, end]`;
}

/**
 * The one refusal wording for a `timeDimensions[].dateRange` value outside
 * the closed contract — shared by the schema door (this file) and, through
 * the `ANALYTICS_DATE_RANGE_UNRECOGNIZED` envelope, by the runtime door and
 * the drivers (#16322), so one condition keeps one wording (the #5240
 * convention). A bare string is judged against {@link DATE_RANGE_PRESETS};
 * anything that is neither a preset name nor a two-bound window is described
 * by {@link describeRefusedDateRange}, i.e. by what is wrong with it.
 *
 * ## ⭐ The ORIGIN is a PARAMETER, not a sentence each caller rewrites
 *
 * Where the refusal happened is the one clause no INPUT can supply: the same
 * value is refused at parse time by {@link AnalyticsDateRangeSchema} and, for a
 * caller past that door, in-process by `analyticsDateRangeUnrecognizedError`
 * (`@objectstack/core`) — `AnalyticsService.query`, `queryDataset` and the
 * dataset executor behind it reached IN PROCESS, and a driver's cube face
 * called directly. ⚠️ Every REST analytics route is a SCHEMA-origin door,
 * `POST /analytics/dataset/query` included: PR #17548 landed a
 * door there that parsed the selection's shared members — `timeDimensions`
 * among them — and #17551 widened it to the WHOLE selection, against
 * `DatasetSelectionSchema` (`api/analytics.zod.ts`, which takes those members
 * off this schema's own shape). Either way the parse is ahead of the executor,
 * so that route's refusal is THIS schema's and says so. Until this parameter existed the
 * shared sentence asserted the SCHEMA origin for both, so an author refused past
 * the door was sent to inspect a parse call that never ran; the one package that
 * noticed (`service-analytics`, #17593) had to OVERWRITE the message instead of
 * reusing it, which is one condition with two wordings — exactly what the #5240
 * convention exists to prevent.
 *
 * ⛔ There is no default. A defaulted origin makes the same false assertion,
 * silently, for every caller who does not think about it.
 *
 * @param input - the refused value, exactly as it arrived.
 * @param origin - `'schema'` when {@link AnalyticsDateRangeSchema} itself refused
 *   the value at parse time, `'runtime'` when a reader past that door did.
 */
export function analyticsDateRangeRefusalMessage(
  input: unknown,
  origin: 'schema' | 'runtime',
): string {
  const window = 'an explicit window is the two-element array [start, end] of ISO dates or '
    + '{date-macro} tokens — e.g. ["2026-01-01", "2026-01-31"] or ["{7_days_ago}", "{today}"], '
    + 'and a single day is that day written as BOTH bounds — ["2026-01-20", "2026-01-20"]';
  const refusedAt = origin === 'schema'
    ? 'Refused at the schema'
    : 'Refused past the schema door, by the analytics reader that received it';
  if (typeof input === 'string') {
    return (
      `${JSON.stringify(input)} is not a dateRange the platform can resolve. A bare string must `
      + `be one of the declared date-range PRESET names (${DATE_RANGE_PRESETS.join(', ')}) — the `
      + `same closed vocabulary the dashboard date filter uses, case-sensitive, snake_case; `
      + `${window}. ${refusedAt} (ANALYTICS_DATE_RANGE_UNRECOGNIZED / 400): an `
      + 'unrecognised spelling used to reach the driver as written and silently widen the window '
      + 'to every row instead of the one you named.'
    );
  }
  return (
    `dateRange must be a date-range preset name (${DATE_RANGE_PRESETS.join(', ')}) or `
    + `${window}; received ${describeRefusedDateRange(input)}. `
    + `${refusedAt} (ANALYTICS_DATE_RANGE_UNRECOGNIZED / 400).`
  );
}

/**
 * `timeDimensions[].dateRange` — a preset name from the closed vocabulary, or
 * an explicit `[start, end]` window: EXACTLY two string bounds.
 *
 * ## ⭐ Why the array arm is a PAIR and not a `string[]` (#17598)
 *
 * It was `z.array(z.string())`, with no length constraint, while the refusal
 * sentence three functions up said "the two-element array [start, end]" and
 * #16322's shipped migration table told an author to write a single day as
 * `['2026-01-20', '2026-01-20']`. So `['2026-01-01']`, `[]` and `[a, b, c]`
 * passed the CONTRACT DOOR and were then refused by every reader behind it
 * (#17593 aligned all four analytics faces on "not exactly two bounds is a
 * refusal"): the door was looser than everything it guards, and only the TYPE
 * was weaker than the sentence beside it. Maintainer ruling A on #17598
 * (decision batch #117 item 3, 2026-09-12) closed that gap in the direction
 * the file already documented — an accept-set NARROWING back onto declared
 * prose, not a new rule.
 *
 * A tuple rather than `z.array(z.string()).length(2)` because the ruling is
 * that "the type says what the prose says": `[string, string]` states the
 * arity to the AUTHOR's compiler, before any parse runs. The ADR-0087 semantic
 * migration entry `analytics-date-range-array-two-bounds-required` carries the
 * rewrite (a one-element window becomes the same day twice; an empty array and
 * 3+ bounds have no conversion and get the structured TODO).
 *
 * @example
 * <!-- os:check -->
 * ```ts
 * import type { AnalyticsQuery } from '@objectstack/spec/data';
 *
 * const timeDimensions: AnalyticsQuery['timeDimensions'] = [
 *   { dimension: 'created_at', granularity: 'day', dateRange: 'last_7_days' },
 *   { dimension: 'created_at', granularity: 'month', dateRange: ['2023-01-01', '2023-01-31'] },
 *   { dimension: 'created_at', dateRange: ['{30_days_ago}', '{today}'] },
 *   { dimension: 'created_at', dateRange: ['2026-01-20', '2026-01-20'] }, // one day: both bounds
 * ];
 * ```
 *
 * A value that is neither raises ONE issue at the field's own path with the
 * prescriptive wording of {@link analyticsDateRangeRefusalMessage}; the
 * runtime door recognises it through {@link isAnalyticsDateRangeRefusalIssue}
 * and answers the ADR-0112 envelope `400 ANALYTICS_DATE_RANGE_UNRECOGNIZED`
 * (registered in `api/error-code-ledger.zod.ts`).
 */
export const AnalyticsDateRangeSchema = z.union(
  [AnalyticsDateRangePresetSchema, z.tuple([z.string(), z.string()])],
  {
    // Zod 4 reports a union with no matching arm as ONE `invalid_union` issue
    // at the union's own path, so the prescription lands on
    // `timeDimensions.N.dateRange` instead of on the two arms' generic texts.
    // That is also what keeps the ARITY refusal a single prescriptive issue
    // rather than the tuple arm's own `too_big` / `too_small` text.
    // ⚠️ At `error.issues` only. The ADR-0114 wire mapper EXPANDS a failed
    // union into its branches (#5014), so the arm's arity text reaches a
    // `fields[]` entry unless something drops it; `fieldsFromZodIssues`
    // (`@objectstack/types`) does, for the branches at this union's own path,
    // keyed on {@link isAnalyticsDateRangeRefusalIssue}. ⛔ Do not read this
    // comment as covering the wire — that half is pinned at both REST doors.
    error: (issue) => (
      issue.code === 'invalid_union' ? analyticsDateRangeRefusalMessage(issue.input, 'schema') : undefined
    ),
  },
);
export type AnalyticsDateRange = z.input<typeof AnalyticsDateRangeSchema>;

/**
 * Is this Zod issue the closed-vocabulary refusal of a
 * `timeDimensions[].dateRange` value? Structural — the union's own
 * `invalid_union` issue at the path this schema declares — so the door that
 * lifts it into `ANALYTICS_DATE_RANGE_UNRECOGNIZED` reads the contract rather
 * than sniffing message prose, and moves with the schema if the field ever
 * moves. Accepts any object with a Zod-issue-shaped `code` and `path` so a
 * door does not need Zod's own types to ask.
 */
export function isAnalyticsDateRangeRefusalIssue(
  issue: { code: string; path: ReadonlyArray<PropertyKey> },
): boolean {
  const p = issue.path;
  return (
    issue.code === 'invalid_union'
    && p.length >= 3
    && p[p.length - 1] === 'dateRange'
    && typeof p[p.length - 2] === 'number'
    && p[p.length - 3] === 'timeDimensions'
  );
}

/**
 * Analytics Query Schema
 * The request format for the Analytics API.
 *
 * Strict as of #4001 batch D. The TOP level was already gated at the one
 * production door — `api/analytics.zod.ts`'s `AnalyticsQueryRequestSchema` is
 * `.extend(…).strict()` since #3878, so an undeclared top-level key answered
 * 400 at `/analytics/query` before this change. What was NOT gated is the
 * level this file owns: closing the base makes the posture hold at every
 * door (a future bare `AnalyticsQuerySchema.parse` included) instead of only
 * at the wrapper that happened to re-apply it, and the nested
 * `timeDimensions[]` item below carries the real behaviour change.
 */
export const AnalyticsQuerySchema = lazySchema(() => strictObject(
  {
    surface: 'this analytics query',
    history: 'Until this shape was closed, an undeclared key here was silently dropped at every door '
      + 'except the strict `/analytics/query` wrapper.',
    // The sibling record dialect (`data/query.zod.ts` `BaseQuerySchema`) spells
    // sorting `orderBy`; the analytics dialect spells it `order`.
    aliases: { orderBy: 'order' },
    guidance: {
      // The second sentence used to point at the cube metric's own `filters` —
      // a key #10414 removed (never suggest a key the schema cannot accept;
      // the `triggerPhrase` lesson in strict-object.ts). It also used to offer
      // folding the condition into the metric's own `sql` expression, which
      // #20943 retired (a member's `sql` is a column reference).
      filters: '`filters` is not an AnalyticsQuery field — use `where` (canonical Query DSL '
        + 'FilterCondition, the same shape find() takes). There is no per-metric filter key '
        + 'either: a measure that counts or sums only some rows is an ADR-0021 dataset measure '
        + 'with its own structured `filter`.',
    },
    // No `extraKeys`: the one extension (`AnalyticsQueryRequestSchema`) adds
    // only the #3878 `retiredKey` tombstones, and a tombstone must never be
    // suggested (the `triggerPhrase` lesson in strict-object.ts).
  },
  {
  cube: z.string().optional().describe('Target cube name (optional when provided externally, e.g. in API request wrapper)'),
  measures: z.array(z.string()).describe('List of metrics to calculate'),
  dimensions: z.array(z.string()).optional().describe('List of dimensions to group by'),

  /**
   * WHERE clause — canonical filter shape per the unified Query DSL
   * (see {@link FilterConditionSchema} in `data/filter.zod.ts` and
   * {@link QuerySchema} in `data/query.zod.ts`). This is the same
   * MongoDB-style filter used by `find()`, dashboard widget `filter`,
   * RLS conditions, etc.
   *
   * @example
   * ```ts
   * { where: { is_active: true, stage: { $nin: ['lost'] } } }
   * ```
   */
  where: FilterConditionSchema.optional().describe(
    'Filtering criteria (canonical Query DSL FilterCondition). An authored `FilterArray` is '
    + 'lowered by `parseFilterAST` on the client before the wire; this field admits only the '
    + 'lowered `FilterCondition` (see `FilterArray` in `data/filter.zod.ts`).'
  ),

  /**
   * Time-bucketed dimensions. Strict as of #4001 batch D — and this item is
   * the batch's live behaviour change at the REST door: the `.strict()` on
   * `AnalyticsQueryRequestSchema` guards only the TOP level, so before this
   * close `{ dimension, granuarity: 'day' }` rode through the strict wrapper
   * with the typo'd granularity silently stripped — the query bucketed the
   * whole range as one group under an ordinary 200 (measured on `main`).
   */
  timeDimensions: z.array(strictObject(
    {
      surface: 'this time dimension',
      history: 'Until this shape was closed, an undeclared key here was silently stripped even at the '
        + 'strict `/analytics/query` door — top-level strictness does not recurse.',
      // The plural is the cube DIMENSION's declaration key; a query's time
      // dimension takes exactly one `granularity`.
      aliases: { granularities: 'granularity' },
    },
    {
      dimension: z.string(),
      granularity: TimeUpdateInterval.optional(),
      // The string arm is the closed preset vocabulary (`'last_7_days'`, never
      // the display spelling `"Last 7 days"` this comment used to show — a
      // value no driver could parse, #16041); the array arm is an explicit
      // `["2023-01-01", "2023-01-31"]` window. See {@link AnalyticsDateRangeSchema}.
      dateRange: AnalyticsDateRangeSchema.optional().describe(
        // The vocabulary is spelled by the module, never restated here — the
        // generated reference page is one of the three copies #4614 retired.
        'Time window for this dimension: a date-range PRESET name from the closed vocabulary in '
        + `\`data/date-range-presets.ts\` (${DATE_RANGE_PRESETS.join(', ')} — e.g. \`'last_7_days'\`), `
        + 'or an explicit `[start, end]` array of ISO dates / {date-macro} tokens (e.g. '
        + '`["2023-01-01", "2023-01-31"]`). Any other string is refused at the schema with '
        + '`400 ANALYTICS_DATE_RANGE_UNRECOGNIZED`.'
      ),
    },
  )).optional().describe(
    'Time-bucketed dimensions. Each entry names a dimension, an optional bucket `granularity`, '
    + 'and an optional `dateRange` — a preset name from the closed date-range vocabulary '
    + '(e.g. `\'last_7_days\'`) or an explicit `[start, end]` window; an unrecognised '
    + 'string answers `400 ANALYTICS_DATE_RANGE_UNRECOGNIZED` instead of silently widening.'
  ),

  order: z.record(z.string(), z.enum(['asc', 'desc'])).optional(),

  /**
   * The row window, applied after `order`: a non-negative integer each.
   *
   * Both were a bare `z.number()` until #21365, and every value outside the
   * non-negative integers answered differently per driver and per face —
   * measured at `POST /analytics/query`: `limit: -1` returned every row on
   * SQLite, a 500 on PostgreSQL and all but the last row on the ObjectQL face;
   * `limit: 1.5` a 500, two rows and one row; `offset: -1` a 500 on both
   * drivers and a slice on the ObjectQL face. No answer was one answer, so the
   * schema refuses them (`400 VALIDATION_FAILED` at the door) rather than any
   * engine guessing. `limit: 0` stays legal — it is `LIMIT 0`, no rows.
   *
   * An `offset` with no `limit` is a valid window (every row after the
   * offset); each face renders it for its own dialect.
   *
   * ⛔ Declared once: `DatasetSelectionSchema` (`api/analytics.zod.ts`) reads
   * these two declarations off this shape, so the dataset door holds the same
   * accept set with no second copy.
   */
  limit: z.number().int().nonnegative().optional().describe(
    'Maximum number of rows to return, applied after `order` — a non-negative integer (`0` returns no rows)',
  ),
  offset: z.number().int().nonnegative().optional().describe(
    'Number of rows to skip before the first row returned, applied after `order` — a non-negative '
    + 'integer; an `offset` with no `limit` returns every row after it',
  ),

  /**
   * Reference timezone (IANA name) for date bucketing. OPTIONAL WITH NO
   * DEFAULT, deliberately (#4538): an ABSENT timezone is a meaningful state —
   * the engine resolves it (`selection.timezone ?? context.timezone ?? 'UTC'`,
   * ADR-0053 Phase 2), and the `/analytics` entry forwards bodies
   * validation-only precisely so a schema default cannot silently override
   * the org-timezone resolution chain (#1982/#2018). The `.default('UTC')`
   * this field used to carry declared a boundary the runtime refused to
   * enforce.
   *
   * [#42847] A name that is no IANA zone is refused here: every reader falls
   * back to UTC for one, so `Asia/Shangai` answered 200 with the days of
   * another calendar. The membership is `Specifier.valueDomain`'s
   * (`iana_time_zone`), the one the workspace's own time zone is held to.
   */
  timezone: z.string().refine(
    (zone) => isValueDomainMember('iana_time_zone', zone),
    { error: '`timezone` is an IANA time zone name, such as `UTC` or `Asia/Shanghai`. Omit it to use the workspace\'s time zone.' },
  ).optional(),
  },
));

export type Metric = z.input<typeof MetricSchema>;
export type Dimension = z.input<typeof DimensionSchema>;
export type CubeJoin = z.input<typeof CubeJoinSchema>;
/** Post-parse shape of {@link CubeJoin} — defaults applied, transforms run (ADR-0122). */
export type CubeJoinParsed = z.infer<typeof CubeJoinSchema>;
export type Cube = z.input<typeof CubeSchema>;
/** Post-parse shape of {@link Cube} — defaults applied, transforms run (ADR-0122). */
export type CubeParsed = z.infer<typeof CubeSchema>;

/**
 * Type-safe factory for an analytics semantic-layer cube. Validates at authoring time via
 * `.parse()` and accepts input-shape config (optional defaults, CEL
 * shorthand) — preferred over a bare `: Cube` literal.
 */
export function defineCube(config: z.input<typeof CubeSchema>): CubeParsed {
  return CubeSchema.parse(config);
}
export type AnalyticsQuery = z.input<typeof AnalyticsQuerySchema>;

