// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { AnalyticsQuerySchema } from '../data/analytics.zod';
import { FilterConditionSchema } from '../data/filter.zod';
import { AggregationFunction, DateGranularity } from '../data/query.zod';
import { DatasetMeasurePolarity } from '../ui/dataset.zod';
import { strictObject } from '../shared/strict-object';
import { ApiErrorSchema, BaseResponseSchema } from './contract.zod';

/**
 * Analytics API Protocol
 * 
 * Defines the HTTP interface for the Semantic Layer.
 * Provides endpoints for executing analytical queries and discovering metadata.
 */

// ==========================================
// 1. API Endpoints
// ==========================================

import { lazySchema } from '../shared/lazy-schema';
import { DATASET_QUERY_BATCH_MAX_QUERIES } from './dataset-query-batch-limit';
export const AnalyticsEndpoint = z.enum([
  '/api/v1/analytics/query', // Execute analysis
  '/api/v1/analytics/meta',  // Discover cubes/metrics
  '/api/v1/analytics/sql',   // Dry-run SQL generation
]);

// ==========================================
// 2. Query Execution
// ==========================================

/**
 * The one sentence a `cube` that names no cube — absent, `null`, not a string,
 * or the empty string — is refused with: by {@link AnalyticsQueryRequestSchema}
 * at the HTTP doors (`POST /analytics/query`, `POST /analytics/sql`) and by the
 * engine's in-process guard, which parses through the same member rather than
 * wording a second rule. Exported so the two cannot drift.
 *
 * Declared ahead of the schema on purpose: under `OS_EAGER_SCHEMAS=1`
 * (`gen:schema`) the factory runs at module evaluation, and a constant below
 * it would still be in its temporal dead zone.
 */
export const ANALYTICS_CUBE_NAME_REQUIRED =
  'Name the cube to query: `cube` takes a cube name, as `GET /analytics/meta` lists them, or a '
  + 'registered object name; an empty string names no cube.';

/**
 * Query Request Body — the BARE `AnalyticsQuery` shape (#3878).
 *
 * The body IS the `AnalyticsQuery`: `cube` + `measures` at the top level with
 * the optional `dimensions` / `where` / `timeDimensions` / `order` / `limit` /
 * `offset` / `timezone` fields beside them. This is what
 * `AnalyticsService.query` (the domain's one implementation,
 * `@objectstack/service-analytics`) consumes and what every real caller
 * (objectui dashboards, `client.analytics.query`) sends.
 *
 * History: this schema used to describe a `{ cube, query: {...}, format }`
 * ENVELOPE — the dialect of the retired degraded shim (#3891), which the real
 * engine never understood (an envelope body inferred a column-less cube and
 * died as an SQL syntax error instead of a shape error). The envelope is
 * rejected now — `.strict()` — and the dispatcher's `/analytics` entry answers
 * 400 with a migration hint. The unimplemented `format` field went with it
 * (declared ≠ enforced: every response is the JSON envelope).
 *
 * `cube` is REQUIRED and NON-EMPTY here: the base `AnalyticsQuerySchema` leaves
 * it optional for the in-process callers that resolve the cube themselves, but
 * a request body names its cube or it names nothing the engine can serve. The
 * empty string used to pass this schema as "a string" and reach the engine,
 * whose own guard threw a plain Error — a client input mistake answered as a
 * 500. The schema refuses it now with one prescriptive sentence,
 * {@link ANALYTICS_CUBE_NAME_REQUIRED}, carried by every refusal of the slot
 * — the type-level `error` for an absent, `null` or non-string `cube`, the
 * `.min(1)` for the empty string — so the most common client mistake, the key
 * left out, reads the prescription too and not Zod's generic words. The
 * ADR-0114 field code still tells the cases apart (`required` / `invalid_type`
 * / `min_length`). The engine's in-process guard (`AnalyticsService.query` /
 * `generateSql`, `@objectstack/service-analytics`) runs a value through this
 * same member and throws the same `VALIDATION_FAILED` refusal, so a caller
 * inside the process and one at the HTTP door read the same answer. A
 * whitespace-only name is a NAME, just one no cube carries, and keeps its
 * `CUBE_NOT_FOUND` answer from the engine.
 */
export const AnalyticsQueryRequestSchema = lazySchema(() =>
  AnalyticsQuerySchema.extend({
    cube: z.string({ error: ANALYTICS_CUBE_NAME_REQUIRED }).min(1, ANALYTICS_CUBE_NAME_REQUIRED).describe(
      'Target cube name — the cube to query, as `GET /analytics/meta` lists them, or a registered '
      + 'object name (read as an auto-inferred cube). Required and non-empty: an empty string names no '
      + 'cube and is refused at the schema.',
    ),
  }).strict()
);

/** One map per row: date dimension name to the half-open range its records fall in. */
const drillRangeRows = () => z.array(z.record(z.string(), z.object({
  field: z.string().describe('The date dimension\'s own `field`'),
  gte: z.string().describe('Inclusive lower bound of the range'),
  lt: z.string().describe('Exclusive upper bound of the range'),
})));

/** One map per row: balance column to date dimension name to the range that number read. */
const balanceRangeRows = () => z.array(z.record(z.string(), z.record(z.string(), z.object({
  field: z.string().describe('The date dimension\'s own `field`'),
  lt: z.string().optional().describe('Exclusive upper bound; left out for a period with no end, whose balance reads each record that has a date'),
}))));

/**
 * Query Response (JSON)
 *
 * `data` IS the producer's declared return: `POST /analytics/query` ends
 * `deps.success(await analyticsService.query(body, ctx))`
 * (`runtime/src/domains/analytics.ts`), so the body under `data` is
 * `IAnalyticsService.query`'s `AnalyticsResult`
 * (`contracts/analytics-service.ts`) — member for member. #13078 restored the
 * parity: this schema used to declare only `rows` / `fields{name,type}` /
 * `sql?`, a strict subset of what the route relays, while the wire really
 * carries `fields[].label` (measured against a real `AnalyticsService` in
 * `packages/client/src/analytics-automation-json-erasure.test.ts`),
 * `format` / `currency` / `percentScale` (the currency / percent-scale
 * renderer chains) and `totals` (the ADR-0021 marginal-aggregate channel).
 *
 * The reasoning is #6442's, recorded on `AnalyticsMetadataResponseSchema`
 * below: when the TS contract and the runtime already agree, the schema is
 * the lone outlier and the SCHEMA moves. A response schema that reads as the
 * route's contract but is narrower than it refuses reads the wire carries —
 * a consumer that bound it (exactly what a sweep reaches for, #12104) would
 * ship a false declaration. Zero runtime change: only the declaration moves.
 *
 * Drift guard: `analytics.test.ts` binds `AnalyticsResultResponse['data']` to
 * `AnalyticsResult` at compile time — narrow either side alone and it goes
 * red. Keep new `AnalyticsResult` members mirrored here (and vice versa).
 */
export const AnalyticsResultResponseSchema = lazySchema(() => BaseResponseSchema.extend({
  data: z.object({
    rows: z.array(z.record(z.string(), z.unknown())).describe('Result rows'),
    fields: z.array(z.object({
      name: z.string(),
      type: z.string().describe(
        'Column data type, in the `DimensionType` vocabulary (`string` / `number` / '
        + '`boolean` / `time` / `geo`). A dimension column carries its cube dimension\'s '
        + 'type; a measure column is `number` except for `min`/`max` over a '
        + '`date`/`datetime`/`time` field, which is `time` — those aggregates return a '
        + 'value of the aggregated field\'s own type. `count`/`count_distinct`, '
        + '`sum`/`avg` and derived measures stay numeric.',
      ),
      label: z.string().optional()
        .describe('Human display label (e.g. measure `label`) — for legends/KPIs.'),
      format: z.string().optional()
        .describe('Display format hint (e.g. measure `format` like "$0,0", "0.0%").'),
      currency: z.string().optional().describe(
        'Resolved ISO 4217 code for a MONETARY measure (explicit measure '
        + '`currency`, then the source field\'s fixed currency — its '
        + '`currencyConfig.defaultCurrency`, read only under `currencyMode: \'fixed\'` '
        + '— then the tenant default). Absent on non-monetary columns, which must '
        + 'never render a symbol, and on a column that carries `currencyField`.',
      ),
      currencyField: z.string().optional().describe(
        '[ADR-0144 D2] The PER-ROW currency of a measure column over a `currencyMode: \'record\'` '
        + 'amount: the `name` of the dimension column in this answer that groups by the amount\'s '
        + 'code field, whose value in each row is that row\'s ISO 4217 code. `currency` is absent '
        + 'when this is present. Only on a `queryDataset` measure column that takes the `sum`, '
        + '`avg`, `min` or `max` of such an amount; never on a `count`.',
      ),
      percentScale: z.enum(['fraction', 'whole']).optional().describe(
        'The column\'s percent SCALE, when it is a percentage: `fraction` for a '
        + '0-1 ratio (`1` renders as "100%"), `whole` for percentage points (`1` '
        + 'renders as "1%"). Resolved from metadata; absent when the column is '
        + 'not a percentage. Renderers that receive it must scale by it instead '
        + 'of guessing from the value.',
      ),
      builtinAggregate: AggregationFunction.optional().describe(
        'Closed aggregate discriminator for a measure column whose display name '
        + 'is the server\'s built-in default: the dataset measure declared an '
        + '`aggregate` and no `label`. A renderer may substitute its own localized '
        + 'name for the aggregate. Absent whenever the author declared a label, and '
        + 'on dimension / derived columns.',
      ),
      aggregate: AggregationFunction.optional().describe(
        'The aggregate a measure column carries, in the closed `AggregationFunction` '
        + 'vocabulary: the dataset measure\'s own `aggregate`, stated whether or not the '
        + 'author declared a `label`, so a renderer can tell a `count` from a `sum` (integer '
        + 'axis ticks for a count, for example). Set on every measure column of a dataset '
        + 'answer (`POST /analytics/dataset/query`, the live query and the draft-data '
        + 'preview alike) whose measure declares an `aggregate`, its `__compare` column '
        + 'included. Absent on dimension columns and on derived measures, which have no '
        + 'single aggregate, and on a cube query answer (`POST /analytics/query`). Unlike '
        + '`builtinAggregate`, it says nothing about who named the column.',
      ),
      nullLabel: z.string().optional().describe(
        'Display name of a dimension column\'s null bucket: the dataset dimension\'s `nullLabel`, '
        + 'resolved at the request locale like `label`. A renderer draws the column\'s null values '
        + 'under it instead of its own default. Set only on a dimension column of a dataset answer '
        + '(`POST /analytics/dataset/query`) whose dimension declares one; absent on measure columns '
        + 'and on a cube query answer. Display copy only: grouping is unchanged.',
      ),
      polarity: DatasetMeasurePolarity.optional().describe(
        'Which direction of change is good news for a measure column: the dataset measure\'s '
        + '`polarity` (`higher` / `lower` / `neutral`), relayed as declared. A renderer colours a '
        + 'period-over-period delta by it: `lower` draws a rise as bad, `neutral` draws no good or '
        + 'bad colour. Set on a measure column of a dataset answer (`POST /analytics/dataset/query`, '
        + 'the live query and the draft-data preview alike) whose measure declares one, its '
        + '`__compare` column included; absent otherwise, on dimension columns, and on a cube query '
        + 'answer. Absent means a rise is drawn as good.',
      ),
    })).describe('Column metadata'),
    sql: z.string().optional().describe('Executed SQL (if debug enabled)'),
    totals: z.array(z.object({
      dimensions: z.array(z.string())
        .describe('The dimension subset this marginal was grouped by (empty array = grand total)'),
      rows: z.array(z.record(z.string(), z.unknown()))
        .describe('The grouping\'s dimension columns plus the same measure columns as the main rows'),
      notAdded: z.record(z.string(), z.enum(['unit', 'currency'])).optional().describe(
        'The selected measures this total has no number for, by name, each with the reason: their cells are `null` in '
        + 'every row of the entry, the comparison included. `unit`: a quantity whose unit is each record\'s own '
        + '(`unitMode: \'record\'`), in a total that does not group by the unit. `currency`: the same for an amount '
        + '(`currencyMode: \'record\'`). A derived measure over such a measure is named too. It follows from the '
        + 'declaration, not from the records. Absent when every measure has its number.',
      ),
    })).optional().describe(
      'Marginal aggregates - one entry per requested totals grouping, in '
      + 'request order, each computed with the measure\'s true aggregate over '
      + 'the underlying data (never re-derived from bucketed values). The '
      + 'grand-total grouping yields a single dimensionless row.',
    ),
    object: z.string().optional().describe(
      'The base object of the dataset the answer was computed from: the dataset\'s '
      + '`object`, by machine name. Every dataset answer (`POST /analytics/dataset/query`) '
      + 'must carry it, whatever dimensions are selected and whether or not rows came '
      + 'back, so a consumer can refresh on that object\'s record changes and drill '
      + 'into its records. Absent on a cube query answer, which has no dataset behind it.',
    ),
    // Drill-through sidecars (ADR-0021 D2) — mirrored member for member from
    // `AnalyticsResult`, where each one's conditions are stated in full.
    dimensionFields: z.record(z.string(), z.string()).optional().describe(
      'Drill-through sidecar: each equality-drillable dimension the answer is grouped '
      + 'by, dimension name to that dataset dimension\'s own `field` (a base-object '
      + 'field or a `relationship.field` path). Set only on a dataset answer '
      + '(`POST /analytics/dataset/query`) that has rows and groups by at least one '
      + 'dimension with a `field` that is not `type: \'date\'`; a date dimension is '
      + 'never listed (see `drillRanges`). Absent on a cube query answer.',
    ),
    drillRawRows: z.array(z.record(z.string(), z.unknown())).optional().describe(
      'Drill-through sidecar, aligned to `rows` by index: each `dimensionFields` '
      + 'dimension name to the stored value that row was grouped by (a select '
      + 'option\'s value, a lookup\'s record id), captured before label resolution '
      + 'rewrites the row to its display label. An exact-match drill filter is built '
      + 'from these, not from the labels in `rows`. Set exactly when `dimensionFields` is.',
    ),
    drillRawTotals: z.array(z.array(z.record(z.string(), z.unknown()))).optional().describe(
      'Drill-through sidecar for `totals`: entry `[i][j]` aligns to `totals[i].rows[j]` '
      + 'and holds the stored value of the `dimensionFields` dimensions that grouping '
      + 'groups by, so the grand-total grouping yields an empty map per row. Set only '
      + 'when `dimensionFields` is and the answer carries at least one `totals` grouping.',
    ),
    drillRanges: drillRangeRows().optional().describe(
      'Drill-through sidecar for date ranges, aligned to `rows` by index: date '
      + 'dimension name to the half-open range `[gte, lt)` that row\'s records fall in '
      + 'on that dimension\'s field. A time bucket gets the span it covers; a date grouped '
      + 'with no granularity gets its own value (the day on a `date` field, the millisecond '
      + 'on a `datetime` one); a '
      + '`timeDimensions[].dateRange` window gets the window the query filtered by on '
      + 'every row, or narrows the bucket entry on the same field to the part inside '
      + 'the window. Bounds are `YYYY-MM-DD` calendar days, or ISO-8601 instants when '
      + 'the source field is `datetime` (a bucket\'s at midnight in the reference '
      + 'timezone); a row whose value on a grouped date is null gets no entry for it (its '
      + 'records are the ones with no value in that field), and a window '
      + 'whose end is an instant or the last supported day gets none. Set only on a '
      + 'dataset answer that has rows and groups by at least one `type: \'date\'` '
      + 'dimension with a `field`, or carries a `dateRange` on a '
      + 'dimension with a `field`; independent of `dimensionFields`. Absent on a cube '
      + 'query answer.',
    ),
    compareDrillRanges: drillRangeRows().optional().describe(
      'Drill-through sidecar for the `<measure>__compare` columns, aligned to `rows` by '
      + 'index and shaped as `drillRanges`: the ranges of the records that row\'s comparison '
      + 'counted, with the shifted window (and the bucket counted in it) on the dimension '
      + '`compareTo` compares, and every other bucket and `dateRange` window as in '
      + '`drillRanges`. A drill on a `__compare` number lists these ranges in place of '
      + '`drillRanges` and of the date windows it sent as `timeDimensions`, AND the equality '
      + 'dimensions AND the base measure\'s `drillScopes` entry AND the request\'s '
      + '`runtimeFilter`; `{}` on a row the '
      + 'comparison counted nothing for. Set only on a dataset answer that has rows and a '
      + '`compareTo`, when every window the comparison ran in has an exact range and the '
      + 'compared dimension, when grouped, has a granularity. Absent on a cube query answer '
      + 'and on a draft-preview answer.',
    ),
    balanceDrillRanges: balanceRangeRows().optional().describe(
      'Drill-through sidecar for balance measures (a dataset measure with `balance`), aligned to '
      + '`rows` by index: each balance column, its `__compare` column included, to the date '
      + 'dimension name and the range that number read, which has no lower bound. A drill on such '
      + 'a number lists these ranges in place of the row\'s `drillRanges` on that field, of the '
      + 'date window sent as `timeDimensions` and of the bounds `runtimeFilter` puts on `field`, '
      + 'AND the equality dimensions AND the measure\'s `drillScopes` entry AND the rest of '
      + '`runtimeFilter`. An empty map means no period was chosen: every record of the row. A '
      + 'column left out of every row\'s map offers no drill, and its measure has no `drillScopes` entry: nothing lies before a period with no start, '
      + 'the period starts after a bound (`$gt`) or ends at an instant, or its date is on a related record. In a grid split by '
      + 'the balance\'s own date each row reads to the end (or the start) of its own bucket, and the row of undated records has no entry. A measure keeps its `drillScopes` entry while any row '
      + 'states its range, so the row\'s own map decides: a balance column missing from it offers no drill on that row. Set only on a dataset '
      + 'answer that has rows and selects a balance measure; absent on a cube query answer and on '
      + 'a draft-preview answer.',
    ),
    balanceDrillTotals: z.array(balanceRangeRows()).optional().describe(
      '`balanceDrillRanges` for the totals: entry `[i][j]` aligns to `totals[i].rows[j]`. A total that '
      + 'leaves out the balance\'s date reads to that end of the whole period (`start`: before it, `end`: through it), so a drill on a total lists by '
      + 'this, never by the ranges of a row under it. Set when `balanceDrillRanges` is and the answer has `totals`.',
    ),
    drillScopes: z.record(z.string(), FilterConditionSchema).optional().describe(
      'Drill-through sidecar per measure: each selected measure name to the list filter, on '
      + 'the answer\'s `object`, that selects the records that measure aggregates: the '
      + 'dataset\'s own `filter`, AND the measure\'s own `filter`, AND, for a measure over a '
      + '`field`, that field holding a value (`{ "$null": false }`; both instants for a '
      + 'duration measure), with each `{token}` resolved as the query resolved it; `{}` when '
      + 'none of these applies. A drill lists the clicked bucket (`dimensionFields` / '
      + '`drillRawRows` / `drillRawTotals`, `drillRanges`) AND the widget\'s own filter AND '
      + 'this scope. A measure is left out when no list filter on `object` selects its records '
      + '(a derived measure; a relationship path under `$not`, in a comparison with a `$field` '
      + 'reference, under `$or` beside a branch that does not need the same related record, or through '
      + 'a relationship that holds several records), and a measure left out offers no drill. Every other relationship path, such as '
      + '`account.region`, is answered as a nested condition, `{ "account": { "region": … } }`, '
      + 'the form a record list serves. Keyed '
      + 'by measure name: a `__compare` column has no entry (see `compareDrillRanges`). Set on '
      + 'every dataset answer (`POST /analytics/dataset/query`) that has rows; absent on a cube '
      + 'query answer and on a draft-preview answer.',
    ),
  }),
}));

// ==========================================
// 3. Metadata Discovery
// ==========================================

/**
 * Meta Request
 */
export const GetAnalyticsMetaRequestSchema = lazySchema(() => z.object({
  cube: z.string().optional().describe('Optional cube name to filter'),
}));

/**
 * A measure or dimension as `GET /analytics/meta` publishes it — the discovery
 * projection, not the authoring definition.
 *
 * `name` is CUBE-QUALIFIED (`"<cube>.<key>"`), which is the form
 * `/analytics/query` expects back in `measures[]` / `dimensions[]`; the
 * unqualified key it was defined under is not published. `title` carries the
 * definition's `label`, so it is the display name a dashboard renders.
 * `description` carries the definition's `description`, and a measure also
 * carries its definition's `format` (#20282, the additive return path the
 * #6442 ruling recorded below); each is absent when the definition declares
 * none.
 *
 * Deliberately narrower than the authoring definitions (`MetricSchema` /
 * `DimensionSchema` in `data/analytics.zod.ts`): `sql` and `granularities`
 * are dropped by the projection and are NOT reachable through this endpoint
 * (#6442). (`filters` used to head this list; #10414 removed it from the
 * authoring definition itself.)
 *
 * Module-local, and NOT exported as its own named schema: `CubeMeta` in
 * `contracts/analytics-service.ts` is already THE name for this shape, so a
 * second exported name would be the permanent synonym ADR-0122 D3 forbids AND a
 * new dual-source export. `analytics.test.ts` binds the two at compile time.
 * This is the dimension member; {@link cubeMetaMeasureShape} adds `format`.
 */
const cubeMetaMemberShape = () => z.object({
  name: z.string().describe('Cube-qualified member name, `"<cube>.<key>"` — the spelling `/analytics/query` accepts'),
  type: z.string().describe(
    'Aggregation type for a measure (`AggregationMetricType`) or data type for a '
    + 'dimension (`DimensionType`). Declared as a string rather than either enum '
    + 'because the projection copies the value through verbatim and this one '
    + 'shape serves both member kinds.',
  ),
  title: z.string().optional().describe('Display label, projected from the definition\'s `label`'),
  description: z.string().optional().describe('Description, projected from the definition\'s `description`'),
});

/** A measure as `GET /analytics/meta` publishes it: the member shape plus `format`. */
const cubeMetaMeasureShape = () => cubeMetaMemberShape().extend({
  format: z.string().optional().describe('Display format, projected from the measure definition\'s `format`'),
});

/**
 * Meta Response
 *
 * Describes the body `GET /api/v1/analytics/meta` actually returns: `data` is a
 * BARE ARRAY of the `CubeMeta` discovery projection — not `{ cubes: Cube[] }`
 * (#6442, ruled by the maintainer 2026-08-08 as "narrow the declaration").
 *
 * The previous declaration described a shape the endpoint has never served, in
 * either implementation: `AnalyticsService.getMeta`
 * (`service-analytics/src/analytics-service.ts`) and its `driver-memory` twin
 * (`memory-analytics.ts`) both answer `Promise< CubeMeta[] >`, and
 * `runtime/src/domains/analytics.ts` hands that array to `success()` verbatim,
 * so it lands directly under `data`. A client written against the old
 * declaration read `data.cubes` and got `undefined`; a client that validated a
 * live response against this schema failed outright. `packages/spec` stated
 * both shapes itself — the TS contract
 * (`contracts/analytics-service.ts`, `getMeta(): Promise< CubeMeta[] >`) already
 * agreed with the runtime, and this schema was the lone outlier.
 *
 * Zero runtime change: the wire body is untouched, only its declaration moves.
 *
 * **Return path if more keys are ever needed** (recorded with the ruling): add
 * the key to the projection above — additive and backwards compatible. ⛔ Do NOT
 * widen this endpoint back to full `CubeSchema` definitions: that would publish
 * each cube's `sql` to every client, a capability expansion with no measured
 * consumer pulling it.
 */
export const AnalyticsMetadataResponseSchema = lazySchema(() => BaseResponseSchema.extend({
  data: z.array(z.object({
    name: z.string().describe('Cube name'),
    title: z.string().optional().describe('Human-readable cube title'),
    description: z.string().optional().describe('Cube description, projected from the cube definition\'s `description`'),
    measures: z.array(cubeMetaMeasureShape()).describe('Measures this cube accepts in `/analytics/query`'),
    dimensions: z.array(cubeMetaMemberShape()).describe('Dimensions this cube accepts in `/analytics/query`'),
  })).describe(
    'Available cubes, each as the `CubeMeta` discovery projection — the cube name, '
    + 'its title and description, and the measures/dimensions a client may name in a query. A bare '
    + 'array: there is no `cubes` wrapper object, and no cube `sql` is published.',
  ),
}));

// ==========================================
// 4. SQL Dry-Run
// ==========================================

export const AnalyticsSqlResponseSchema = lazySchema(() => BaseResponseSchema.extend({
  data: z.object({
    sql: z.string(),
    params: z.array(z.unknown()),
  }),
}));

// ==========================================
// 5. Dataset Selection (ADR-0021)
// ==========================================

/**
 * [#17551] The refusal sentence for a `compareTo.kind` outside the closed pair
 * — ONE wording for ONE condition, shared by the two doors that can raise it.
 *
 * The condition is reachable from two places and they must not disagree
 * (the #5240 convention; `analyticsDateRangeRefusalMessage` in
 * `data/analytics.zod.ts` is the same builder for the date-range vocabulary,
 * and this one is written to its shape deliberately):
 *
 * - **`'schema'`** — {@link DatasetCompareToSchema} refused the value at parse
 *   time. Every `POST /analytics/dataset/query` body passes through it.
 * - **`'runtime'`** — a reader PAST that door refused it: `shiftRange`
 *   (`service-analytics/src/dataset-executor.ts`), reached in-process by a
 *   caller that never posted a body at all.
 *
 * ⛔ There is no default `origin`. A defaulted one makes the same false
 * assertion, silently, for every caller who does not think about it: an author
 * refused past the door would be sent to inspect a parse that never ran.
 *
 * @param input - the refused value, exactly as it arrived.
 * @param origin - `'schema'` when {@link DatasetCompareToSchema} refused it at
 *   parse time, `'runtime'` when a reader past that door did.
 */
export function datasetCompareKindRefusalMessage(
  input: unknown,
  origin: 'schema' | 'runtime',
): string {
  const refusedAt = origin === 'schema'
    ? 'Refused at the schema (VALIDATION_FAILED / 400)'
    : 'Refused past the schema door, by the analytics executor that received it (DATASET_INVALID / 400)';
  return (
    `compareTo.kind ${JSON.stringify(input)} is not a comparison window this platform implements. `
    + "The two it runs are 'previousPeriod' (the window ending the day before this one starts: whole "
    + 'calendar months step back by that many months, any other window by its number of days) and '
    + "'previousYear' (the same window one calendar year back). Name one of those, or "
    + `drop compareTo. ${refusedAt}: an unrecognised spelling used to reach the executor and answer `
    + 'with a previous-period comparison under an ordinary 200, which no status, header or field in '
    + 'the response distinguished from the comparison the caller asked for.'
  );
}

// The `{ offset }` arm authors carry from before #5011. It was never a member
// of this contract: the dashboard widget declared it, `DatasetWidget` forwarded
// it verbatim into a shape with no `offset` in it, and the executor threw
// `compareTo requires a timeDimension "undefined"` — which took the whole
// widget down. `//` rather than a doc comment deliberately (the `COMPARE_TO_*`
// convention in `ui/dashboard.zod.ts`): build-docs lifts JSDoc onto the
// reference page, and an upgrade note is not a doc for a shape that exists.
const COMPARE_TO_OFFSET_ON_THE_WIRE_RETIRED =
  '`compareTo.offset` is not a member of this contract and never was — the analytics executor has '
  + 'no `offset` concept, so a body carrying one reached it and threw. Write the kind instead: '
  + "`compareTo: { kind: 'previousPeriod' }` for the window just before this one, "
  + "`compareTo: { kind: 'previousYear' }` for the same window a calendar year back — "
  + "`{ offset: '1y' }` is exactly `previousYear`. For any other duration (`'7d'`, `'1M'`, …) there "
  + 'is no faithful one-key rewrite: state the window you want on the `timeDimensions[]` entry this '
  + 'comparison anchors on, and compare it with `previousPeriod`, which steps whole calendar months '
  + '(a month, a quarter, a year) back by that many months, and any other window back by its number of days.';

// The bare-string form the pre-#5011 dashboard documented. It is not a key, so
// `guidance` cannot reach it: it arrives as `invalid_type` (a string where an
// object is declared), which is what `retiredForms` answers.
const COMPARE_TO_STRING_ON_THE_WIRE_RETIRED = (kind: 'previousPeriod' | 'previousYear') =>
  `\`compareTo: '${kind}'\` (the bare string form) is not a member of this contract — the `
  + 'comparison directive is an object. Write `compareTo: { kind: '
  + `'${kind}' }\` instead: same comparison, spelled the way the analytics executor reads it. Add `
  + '`dimension` only when the selection has more than one dated time dimension; with one, the '
  + 'executor resolves it.';

/**
 * `DatasetSelection.compareTo` — the period-over-period directive the ADR-0021
 * dataset executor implements, as a closed wire shape.
 *
 * ## Why this is a TRANSCRIPTION and not a new contract (#17551)
 *
 * `DatasetCompareTo` has been a published TypeScript interface since #5011
 * (`contracts/analytics-service.ts`) and `dashboard.widgets[].compareTo`
 * already declares the same two members as a `strictObject` — the widget's
 * copy being, in its own words, 「a thin projection of
 * `DatasetSelection.compareTo`」. What had no declaration was the WIRE: the
 * dataset route forwarded `compareTo` to the executor unparsed, so the
 * authoring path was doored and the HTTP path was not. This schema is the
 * already-published text made executable; it adds no member and no accepted
 * value.
 *
 * ⚠️ It is NOT the widget's schema re-used. The two carry different
 * prescriptions because they are read by authors at different moments — the
 * widget's point at neighbouring WIDGET keys (`options.dateGranularity`, the
 * widget's own `filter`), which do not exist on a wire selection. What they
 * share is the vocabulary, and that is shared by construction: `kind`'s refusal
 * sentence is {@link datasetCompareKindRefusalMessage}, the one builder the
 * executor also raises.
 */
export const DatasetCompareToSchema = lazySchema(() => strictObject(
  {
    surface: 'this compareTo directive',
    history: 'Until this shape was closed, an undeclared key here rode the wire into the dataset '
      + 'executor, which read the two members it knows and ignored the rest.',
    // The same near-misses `dashboard.widgets[].compareTo` curated in #5042 and
    // #5011, minus the two that name widget-only slots: an author reaching for
    // a word on the widget reaches for it here too, and the wire is where an
    // AI-written body arrives.
    aliases: {
      type: 'kind',
      mode: 'kind',
      field: 'dimension',
      dateField: 'dimension',
      timeDimension: 'dimension',
    },
    guidance: {
      // The retired `{ offset }` arm (#5011) and the words measured beside it.
      // The executor never had an `offset` concept, so this is not a rename.
      offset: COMPARE_TO_OFFSET_ON_THE_WIRE_RETIRED,
      period: COMPARE_TO_OFFSET_ON_THE_WIRE_RETIRED,
      duration: COMPARE_TO_OFFSET_ON_THE_WIRE_RETIRED,
      interval: COMPARE_TO_OFFSET_ON_THE_WIRE_RETIRED,
      shift: COMPARE_TO_OFFSET_ON_THE_WIRE_RETIRED,
      granularity: 'a comparison window carries no granularity — it shifts a window, it does not '
        + 'bucket one. Bucketing is `dateGranularity` on the selection itself (or a '
        + "`timeDimensions[]` entry's own `granularity`), and the comparison pass reuses whatever "
        + 'the primary pass resolved.',
      dateRange: '`compareTo` shifts a window it does not declare — put the window on the '
        + '`timeDimensions[]` entry this comparison anchors on (`{ dimension, dateRange }`) and '
        + 'name that dimension here, or omit `dimension` and let the executor resolve it.',
    },
    retiredForms: {
      previousPeriod: COMPARE_TO_STRING_ON_THE_WIRE_RETIRED('previousPeriod'),
      previousYear: COMPARE_TO_STRING_ON_THE_WIRE_RETIRED('previousYear'),
    },
  },
  {
    /**
     * Which comparison window to run.
     *
     * `previousPeriod` = the window just before the resolved one: whole calendar
     * months step back by that many months, any other window by its number of
     * days (`shared/previous-window.ts`); `previousYear` = the same window one
     * calendar year back.
     * Those are the two the executor implements, and the refusal for anything
     * else is the shared sentence, not zod's bare option list — an
     * unrecognised spelling used to come back as a previous-period comparison
     * under a 200.
     */
    kind: z.enum(['previousPeriod', 'previousYear'], {
      error: (issue) => datasetCompareKindRefusalMessage(issue.input, 'schema'),
    }).describe(
      'Comparison window: previousPeriod (just before this one: whole calendar months step back by '
      + 'that many months, any other window by its number of days) or previousYear (the same window '
      + 'one calendar year back)',
    ),
    /**
     * The time dimension (by name) whose `dateRange` is shifted.
     *
     * OPTIONAL, and resolved BY THE EXECUTOR when omitted — exactly one dated
     * candidate is shifted; zero or several is a loud error naming what it
     * found. That rule lives at the producer of the comparison (PD #12), so
     * every caller gets the same answer or the same error; ⛔ a consumer must
     * never paper over it by guessing a dimension.
     */
    dimension: z.string().optional().describe(
      'Time dimension to shift; omit when the selection has exactly one dated time dimension',
    ),
  },
));

/**
 * `DatasetSelection.totals` — the ADR-0021 marginal-aggregate request.
 *
 * Each grouping is a subset of `dimensions` to additionally aggregate by, and
 * `[]` requests the grand total. The selection is re-run grouped only by those
 * dimensions, so every total is the measure's TRUE aggregate over the
 * underlying rows — the ADR-0021 governance line that forbids client-side
 * re-aggregation.
 */
export const DatasetTotalsSchema = lazySchema(() => strictObject(
  {
    surface: 'this totals request',
    history: 'Until this shape was closed, an undeclared key here rode the wire into the dataset '
      + 'executor, which reads `groupings` and nothing else.',
    aliases: {
      grouping: 'groupings',
      groupBy: 'groupings',
      subtotals: 'groupings',
    },
    guidance: {
      // The RESPONSE spells the same idea `dimensions` (`AnalyticsResult.totals[].dimensions`),
      // so reaching for it on the REQUEST is a cross-direction near-miss, not a typo.
      dimensions: '`dimensions` is how a total is reported back '
        + '(`AnalyticsResult.totals[].dimensions`), not how it is requested. Ask for it as '
        + '`totals: { groupings: [[...dimension names], []] }` — one entry per marginal, `[]` for '
        + 'the grand total.',
      grandTotal: 'the grand total is the EMPTY grouping, not a flag: '
        + '`totals: { groupings: [[]] }`.',
    },
  },
  {
    /**
     * One entry per marginal, in request order; the results arrive on
     * `AnalyticsResult.totals` in that same order. `[]` is the grand total, so
     * a matrix report asks for `{ groupings: [rowDims, columnDims, []] }`.
     *
     * `order` / `limit` / `offset` do not apply to totals queries — a total
     * always covers the full selection.
     */
    groupings: z.array(z.array(z.string())).describe(
      'Dimension subsets to additionally aggregate by, in request order; the empty subset is the '
      + 'grand total',
    ),
  },
));

/**
 * `DatasetSelection` — a presentation's selection against a dataset (ADR-0021),
 * and the body `POST /api/v1/analytics/dataset/query` posts under `selection`.
 *
 * Report/dashboard widgets bind to a dataset and pick dimensions/measures BY
 * NAME; this is the wire shape that request carries.
 *
 * ## Why this schema exists, and why it is a NARROWING onto published text
 *
 * [#17551, ruled] `DatasetSelection` was a TypeScript **interface** with no Zod
 * schema anywhere in the repo. PR #17548 put a door on the route, but only over
 * the SEVEN members the selection shares with `AnalyticsQuery`, parsed as a
 * projection; the four dataset-only members — `runtimeFilter`,
 * `dateGranularity`, `compareTo`, `totals` — were 「declared in TypeScript,
 * published in the api-surface, and enforced by nothing on the wire」. The
 * measured consequence was #17550: `compareTo: { kind: 'nonsense' }` came back
 * as a previous-period comparison under a 200, a number a dashboard renders and
 * a person reads as fact.
 *
 * Every member below is a transcription of a member this file's sibling
 * (`contracts/analytics-service.ts`) has published since ADR-0021. Nothing is
 * added, and nothing that the interface permits is refused.
 *
 * ## The seven shared members are taken BY REFERENCE, not retyped
 *
 * ⭐ `dimensions` / `measures` / `timeDimensions` / `order` / `limit` /
 * `offset` / `timezone` are read straight off `AnalyticsQuerySchema.shape`.
 * The interface already declared `timeDimensions` by reference
 * (`AnalyticsQuery['timeDimensions']`), and the door's own projection list is
 * a standing claim that the other six agree. Taking the declarations
 * themselves makes that claim STRUCTURAL: there is no second copy to drift,
 * and a member that leaves `AnalyticsQuery` fails the build here rather than
 * silently becoming a private dialect.
 *
 * ⛔ `runtimeFilter` is deliberately NOT read off `where`. They carry the same
 * `FilterCondition`, but they are different keys on each side, and the alias
 * table below is what tells an author so.
 *
 * ## Strict, like every other analytics door
 *
 * `AnalyticsQuerySchema` has been `.strict()` since #4001 and the sibling
 * request body is `.strict()` too. An undeclared key on a selection was never
 * declared; it was silently dropped, and the widget behind it answered a
 * narrower question than its author asked. It is now named, echoed back, and
 * pointed at the canonical key where one exists.
 */
export const DatasetSelectionSchema = lazySchema(() => {
  const shared = AnalyticsQuerySchema.shape;
  return strictObject(
    {
      surface: 'this dataset selection',
      history: 'Until this shape was closed, `runtimeFilter`, `dateGranularity`, `compareTo` and '
        + '`totals` were declared in TypeScript and enforced by nothing on the wire, and any other '
        + 'key was dropped without a word.',
      aliases: {
        // ⭐ MEASURED, not invented: `analytics-selection-door.ts` names this
        // exact pair as the near-miss its projection list must keep out —
        // 「`runtimeFilter` vs `where` — same `FilterCondition`, a different key
        // on each side」. The sibling body spells it `where`; a dataset
        // selection spells it `runtimeFilter`.
        where: 'runtimeFilter',
        filter: 'runtimeFilter',
        filters: 'runtimeFilter',
        // The sibling record dialect spells sorting `orderBy`; the analytics
        // dialect spells it `order` (`AnalyticsQuerySchema` carries the same
        // entry for the same reason).
        orderBy: 'order',
        // `ui/dataset.zod.ts` curates exactly these for the same target.
        granularity: 'dateGranularity',
        granularities: 'dateGranularity',
        dateBucket: 'dateGranularity',
        bucket: 'dateGranularity',
        // The dashboard widget spells its measure list `values`; a selection
        // spells it `measures`.
        values: 'measures',
      },
      guidance: {
        // The report's switch: a boolean there, a list of dimensions here.
        hideZeroRows: '`hideZeroRows` is a report key. A selection names the dimensions that make one drawn row: '
          + "`hideZeroRowsBy: ['item']`.",
        cube: '`cube` is an `AnalyticsQuery` member, not a selection member — a dataset selection '
          + 'names no cube. The dataset is addressed one level up, beside `selection`: '
          + '`dataset` (an inline definition) or `datasetName` (a saved one).',
        dataset: '`dataset` belongs one level up, beside `selection` — the request body is '
          + '`{ dataset | datasetName, selection }`, and the selection itself carries only the '
          + "dataset's dimension and measure NAMES.",
        datasetName: '`datasetName` belongs one level up, beside `selection` — the request body is '
          + '`{ dataset | datasetName, selection }`.',
        previewDrafts: '`previewDrafts` is a request-body flag, one level up beside `selection`, '
          + 'not a selection member.',
      },
    },
    {
      /** Dimension names from the dataset. */
      dimensions: shared.dimensions,
      /** Measure names from the dataset (may include derived measures). */
      measures: shared.measures,
      /**
       * Presentation-scope filter, ANDed with the dataset's intrinsic filter
       * at render. Same canonical `FilterCondition` the sibling body spells
       * `where` — a different key, deliberately, because it composes with the
       * dataset's own filter rather than replacing it.
       */
      runtimeFilter: FilterConditionSchema.optional().describe(
        "Presentation-scope filter (canonical Query DSL FilterCondition), ANDed with the dataset's "
        + 'intrinsic filter at render',
      ),
      /** Optional time-dimension windows passed through to the runtime. */
      timeDimensions: shared.timeDimensions,
      /**
       * Presentation-scope date bucketing (framework#3588). Applies to every
       * selected dimension the dataset declares as a `date` dimension, so a
       * widget can bucket a trend by month without the dataset having to
       * declare that granularity for every consumer.
       *
       * Precedence, per dimension: an explicit `timeDimensions` entry for that
       * dimension wins, then this selection-level granularity, then the
       * dataset dimension's own `dateGranularity` default. Unset leaves each
       * dimension on its dataset default (which may be no bucketing at all —
       * grouping by the raw column).
       */
      dateGranularity: DateGranularity.optional().describe(
        'Presentation-scope date bucketing applied to every selected `date` dimension; an explicit '
        + "`timeDimensions` entry wins over it, and the dataset dimension's own default is used "
        + 'when neither is set',
      ),
      /**
       * Result ordering, applied by key in insertion order
       * (`{ revenue: 'desc' }`).
       *
       * Every key must be a selected dimension, a selected measure, or a
       * `<measure>__compare` column; anything else is rejected by the executor
       * rather than silently ignored. Ordering is applied AFTER measure-scoped
       * filters are merged, `compareTo` columns are attached, and derived
       * measures are evaluated — so a derived measure (e.g. a win-rate ratio)
       * is a valid sort key even though no single SQL statement computes it.
       *
       * ⛔ The KEYS are judged by the executor, against the dataset this
       * selection runs on; this schema judges only the DIRECTION, which is all
       * a dataset-free parse can know.
       */
      order: shared.order,
      /**
       * Max rows to return, applied after `order`. When `limit` is set without
       * `order`, rows are ordered by the selected dimensions ascending first,
       * so the truncated window is deterministic rather than an arbitrary
       * subset.
       */
      limit: shared.limit,
      offset: shared.offset,
      /**
       * Compare-to directive — runs a shifted query and attaches
       * `<measure>__compare` columns. On a bucketed time axis, a bucket the
       * shifted window has no counterpart for (29 to 31 March against February)
       * answers `null` there; one whose counterpart holds no records answers
       * the empty value of its aggregate (`0` for a count or a sum).
       */
      compareTo: DatasetCompareToSchema.optional().describe(
        'Period-over-period comparison window ({ kind, dimension? }); attaches `<measure>__compare` '
        + 'columns',
      ),
      /**
       * Server-side totals (matrix subtotals + grand total). Results arrive on
       * `AnalyticsResult.totals` in request order.
       */
      totals: DatasetTotalsSchema.optional().describe(
        'Server-side marginal aggregates; each grouping is a dimension subset to additionally '
        + 'aggregate by, `[]` being the grand total',
      ),
      /**
       * Leave out the groups whose every number is zero. The list names the
       * selected dimensions that make ONE drawn row: every dimension for a flat
       * table, the down axis for a cross-tab, whose row is then kept or left
       * out whole. A group is left out when every selected measure and every
       * `<measure>__compare` column of every grid row in it is 0 or empty, at
       * the decimal places the summed field declares.
       *
       * Applied to the assembled grid, before `order` and `limit`, so a page is
       * full. {@link DatasetTotalsSchema} groupings are aggregated without it:
       * a total is what it is when the member is absent.
       *
       * ⛔ Whether each name is a SELECTED dimension is judged by the executor,
       * as an `order` key is; this schema sees no dataset.
       */
      hideZeroRowsBy: z.array(z.string()).min(1).optional().describe(
        'Leave out the groups whose every measure is 0 or empty; names the selected dimensions that make one drawn '
        + 'row. Applied before `order` and `limit`, so every group is read before `limit` cuts a page; `totals` are '
        + 'unchanged',
      ),
      timezone: shared.timezone,
    },
  );
});

// ==========================================
// 3. Batch dataset query
// ==========================================

// [#40029] Declared in the zod-free `./dataset-query-batch-limit`, so a browser's first load reads it
// without this schema module; served from here as before.
export { DATASET_QUERY_BATCH_MAX_QUERIES } from './dataset-query-batch-limit';

/**
 * Batch dataset query request — several `POST /api/v1/analytics/dataset/query`
 * bodies sent as one request, answered by
 * {@link DatasetQueryBatchResponseSchema}.
 *
 * ## Each query is the single door's body, judged by the single door
 *
 * `queries[i]` is exactly the body `POST /analytics/dataset/query` takes —
 * `{ dataset | datasetName, selection, previewDrafts? }`, with `selection` a
 * {@link DatasetSelectionSchema} — and the server judges it exactly as that
 * door judges it: the same outer-body check, the same selection parse, the same
 * dataset resolution, and the same permission, row-level and field-level reads,
 * as the same caller. A query the single door would refuse is refused here in
 * its own entry of the answer, with the HTTP status that door answers and its
 * refusal mapped into the house error envelope
 * ({@link DatasetQueryBatchEntrySchema} says how).
 *
 * ⛔ That is why this schema does not parse a query's members. A second parse
 * here would refuse a whole batch for one malformed query and could disagree
 * with the single door about what is malformed. At this level a query is only
 * a JSON object; everything inside it is the single door's to judge.
 *
 * ## A query is named by its position
 *
 * The answer's `results[i]` answers `queries[i]`, and the array order is the
 * only identity. No caller id is carried: the caller already holds the order
 * it sent (a dashboard sends its widgets in render order), and an id would be
 * a second identity the server has to keep unique — a rule a published JSON
 * Schema cannot state, and one more way to refuse a whole batch.
 *
 * ## When the whole batch is refused
 *
 * Only when the batch itself is malformed: a body that is not this object,
 * `queries` that is not an array, an empty `queries`, more than
 * {@link DATASET_QUERY_BATCH_MAX_QUERIES} queries, or a query that is not a
 * JSON object. That refusal is the house error envelope with no `data` —
 * `400` and `{ success: false, error: { code: 'VALIDATION_FAILED', message } }`
 * — and no query runs. A refusal that does not depend on any query (the
 * caller is not authenticated, the deployment has no analytics service) also
 * answers the whole request, with the status the single door answers it with.
 */
export const DatasetQueryBatchRequestSchema = lazySchema(() => z.object({
  queries: z.array(
    z.record(z.string(), z.unknown()).describe(
      'One `POST /analytics/dataset/query` body — `{ dataset | datasetName, selection, previewDrafts? }` — '
      + 'judged exactly as that door judges it, as the same caller. Its members are not parsed at the batch '
      + 'level: a query the single door refuses is refused in its own answer entry, never the whole batch.',
    ),
  ).min(1).max(DATASET_QUERY_BATCH_MAX_QUERIES).describe(
    'The dataset queries, in order; `results[i]` of the answer answers `queries[i]`. At least one and at most '
    + `${DATASET_QUERY_BATCH_MAX_QUERIES}; an empty or over-long list refuses the whole batch (400 VALIDATION_FAILED).`,
  ),
}).strict());

/**
 * One entry of a batch answer: the single door's answer to that query, or the
 * single door's refusal of it. Exactly one of the two, so a refused query can
 * never be read as an empty result.
 *
 * - `{ data }` — what `POST /analytics/dataset/query` answers with a 200: the
 *   dataset `AnalyticsResult`, the same object
 *   `AnalyticsResultResponse['data']` declares.
 * - `{ status, error }` — that door's refusal of the query. `status` is the
 *   HTTP status the door answers with, and it is the authority: `error.httpStatus`,
 *   when present, equals `status`.
 *
 * `error` is the refusal MAPPED into the house error envelope
 * (`ApiErrorSchema`), not the door's response body relayed as it is: the single
 * door does not answer every refusal in that shape. The batch door writes:
 *
 * - `code` — a member of the closed vocabulary. A code the door answers that
 *   is not a member moves to `declaredCode`, and `code` carries the member the
 *   status derives, the rule `ApiErrorSchema` states for every door.
 * - `message` — the door's refusal sentence. For an undeclared server fault,
 *   which the door answers as `{ code, error }` with no `message`, it is the
 *   outward text the door carries under `error`, withheld as the door withholds
 *   it.
 * - `details` — where the door's refusal has them (the field-addressed
 *   `details.fields[]` of a validation refusal, for one).
 */
export const DatasetQueryBatchEntrySchema = lazySchema(() => z.union([
  z.object({
    data: AnalyticsResultResponseSchema.shape.data.describe(
      'The answer `POST /analytics/dataset/query` gives this query: the dataset `AnalyticsResult`.',
    ),
  }).strict(),
  z.object({
    status: z.number().int().min(400).max(599).describe(
      'The HTTP status `POST /analytics/dataset/query` answers this query with. The authority: '
      + '`error.httpStatus`, when present, equals it.',
    ),
    error: ApiErrorSchema.describe(
      'That door\'s refusal of this query, mapped into the house error envelope: a vocabulary `code` '
      + '(a code outside the vocabulary moves to `declaredCode`), a `message`, and `details` where the '
      + 'refusal has them.',
    ),
  }).strict(),
]));

/**
 * Batch dataset query answer — the house success envelope around one entry
 * per query, in request order.
 *
 * `data.results` has exactly as many entries as the request had queries, and
 * `results[i]` answers `queries[i]`. Each entry is answered or refused on its
 * own ({@link DatasetQueryBatchEntrySchema}): one refused query never fails the
 * others, and the envelope's `success` is `true` whenever the batch itself was
 * accepted, however many of its queries were refused. A batch refused whole
 * answers the error envelope with no `data` instead (see
 * {@link DatasetQueryBatchRequestSchema}).
 */
export const DatasetQueryBatchResponseSchema = lazySchema(() => BaseResponseSchema.extend({
  data: z.object({
    results: z.array(DatasetQueryBatchEntrySchema).describe(
      'One entry per query, in request order: the query\'s answer (`data`) or its refusal (`status` + `error`).',
    ),
  }).strict(),
}));

export type AnalyticsEndpoint = z.input<typeof AnalyticsEndpoint>;
export type AnalyticsQueryRequest = z.input<typeof AnalyticsQueryRequestSchema>;
/**
 * #13078 — previously this schema had NO exported type at all
 * (`protocol.zod.ts` kept a module-local `z.infer` alias), so a consumer could
 * not name the route's response even after the schema said the right thing.
 * Exported exactly as every sibling in this file is: `z.input` + `Parsed`.
 */
export type AnalyticsResultResponse = z.input<typeof AnalyticsResultResponseSchema>;
/** Post-parse shape of {@link AnalyticsResultResponse} — defaults applied, transforms run (ADR-0122). */
export type AnalyticsResultResponseParsed = z.infer<typeof AnalyticsResultResponseSchema>;
export type AnalyticsMetadataResponse = z.input<typeof AnalyticsMetadataResponseSchema>;
/** Post-parse shape of {@link AnalyticsMetadataResponse} — defaults applied, transforms run (ADR-0122). */
export type AnalyticsMetadataResponseParsed = z.infer<typeof AnalyticsMetadataResponseSchema>;
export type AnalyticsSqlResponse = z.input<typeof AnalyticsSqlResponseSchema>;
/** Post-parse shape of {@link AnalyticsSqlResponse} — defaults applied, transforms run (ADR-0122). */
export type AnalyticsSqlResponseParsed = z.infer<typeof AnalyticsSqlResponseSchema>;
export type GetAnalyticsMetaRequest = z.input<typeof GetAnalyticsMetaRequestSchema>;

/**
 * [#17551] The ADR-0021 comparison directive. THE declaration: the
 * `DatasetCompareTo` name `@objectstack/spec/contracts` publishes is this type
 * re-exported, never a second interface beside it.
 */
export type DatasetCompareTo = z.input<typeof DatasetCompareToSchema>;
/** The ADR-0021 marginal-aggregate request (`DatasetSelection.totals`). */
export type DatasetTotals = z.input<typeof DatasetTotalsSchema>;
/**
 * [#17551] A presentation’s selection against a dataset (ADR-0021) — the body
 * `POST /api/v1/analytics/dataset/query` posts under `selection`. THE
 * declaration: the `DatasetSelection` name `@objectstack/spec/contracts`
 * publishes is this type re-exported.
 */
export type DatasetSelection = z.input<typeof DatasetSelectionSchema>;

/** Request body of the batch dataset query: several single-door bodies, in order. */
export type DatasetQueryBatchRequest = z.input<typeof DatasetQueryBatchRequestSchema>;
/** Post-parse shape of {@link DatasetQueryBatchRequest} — defaults applied, transforms run (ADR-0122). */
export type DatasetQueryBatchRequestParsed = z.infer<typeof DatasetQueryBatchRequestSchema>;
/** One entry of a batch dataset query answer: the query's answer or its refusal. */
export type DatasetQueryBatchEntry = z.input<typeof DatasetQueryBatchEntrySchema>;
/** Post-parse shape of {@link DatasetQueryBatchEntry} — defaults applied, transforms run (ADR-0122). */
export type DatasetQueryBatchEntryParsed = z.infer<typeof DatasetQueryBatchEntrySchema>;
/** Answer of the batch dataset query: one entry per query, in request order. */
export type DatasetQueryBatchResponse = z.input<typeof DatasetQueryBatchResponseSchema>;
/** Post-parse shape of {@link DatasetQueryBatchResponse} — defaults applied, transforms run (ADR-0122). */
export type DatasetQueryBatchResponseParsed = z.infer<typeof DatasetQueryBatchResponseSchema>;
