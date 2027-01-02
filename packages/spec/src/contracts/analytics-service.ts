// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { AnalyticsQuery, Cube } from '../data/analytics.zod.js';
import type { DatasetSelection } from '../api/analytics.zod.js';
import type { FilterCondition } from '../data/filter.zod.js';
import type { AggregationFunction } from '../data/query.zod.js';
import type { PercentScale } from '../data/percent-scale.js';
import type { ExecutionContext } from '../kernel/execution-context.zod.js';
import type { Dataset, DatasetMeasurePolarity } from '../ui/dataset.zod.js';

/**
 * IAnalyticsService - Analytics / BI Service Contract
 *
 * Defines the interface for analytical query execution and semantic layer
 * metadata discovery in ObjectStack. Concrete implementations (Cube.js, custom, etc.)
 * should implement this interface.
 *
 * Follows Dependency Inversion Principle - plugins depend on this interface,
 * not on concrete analytics engine implementations.
 *
 * Aligned with CoreServiceName 'analytics' in core-services.zod.ts.
 */

/**
 * An analytical query definition.
 *
 * [#4538] Re-exported from the zod source (`AnalyticsQuerySchema`,
 * data/analytics.zod.ts) instead of a hand-written mirror — the mirror had
 * drifted (`where` had decayed to `Record<string, unknown>` where the schema
 * declares the canonical `FilterCondition`; `timeDimensions[].granularity`
 * to bare `string`). One shape, both tiers: the schema carries no
 * `.default()`/`.transform()` — `timezone` is genuinely optional, because an
 * absent timezone means "the engine resolves it" (org-timezone chain,
 * #1982/#2018) — so what a caller authors is exactly what an executor
 * receives.
 */
export type { AnalyticsQuery } from '../data/analytics.zod.js';

/**
 * Analytics query result
 */
export interface AnalyticsResult {
    /** Result rows */
    rows: Record<string, unknown>[];
    /** Column metadata */
    fields: Array<{
        name: string;
        /**
         * The column's data type, in the `DimensionType` vocabulary
         * (`string` / `number` / `boolean` / `time` / `geo`) — one wire
         * position, one vocabulary.
         *
         * A DIMENSION column carries its cube dimension's type, so a date axis
         * has always said `time`. A MEASURE column says `number`, with ONE
         * correction: `min`/`max` over a `date` / `datetime` / `time` field
         * says `time` (#15768). Those two aggregates return a value OF THE
         * AGGREGATED FIELD'S OWN TYPE, so the value beside the descriptor is an
         * instant, a calendar day or a clock time — describing it as a number
         * left a formatter that branches on this key unable to reach its
         * temporal branch at all.
         *
         * Everything else in the closed `AggregationFunction` vocabulary is
         * numeric whatever it reads and is unchanged: `count` /
         * `count_distinct` count rows and values, `sum` / `avg` over a temporal
         * column are refused by no layer and answered by the backend (an epoch
         * mean on SQLite, an error on Postgres), so there is no one value for a
         * type to describe. A derived measure is numeric by construction —
         * `computeDerived` coerces its operands with `Number()`.
         *
         * The correction is tiered "cannot answer, do not block": a host with
         * no source-field metadata, and a measure over a relationship PATH,
         * both leave the column exactly as the query layer produced it.
         */
        type: string;
        /** Human display label (e.g. measure `label`) — for legends/KPIs. */
        label?: string;
        /** Display format hint (e.g. measure `format` like "$0,0", "0.0%"). */
        format?: string;
        /**
         * The resolved ISO 4217 code for a MONETARY measure, by the currency
         * chain: explicit measure `currency` → the source field's FIXED
         * currency (`currencyConfig.defaultCurrency`, read only under
         * `currencyMode: 'fixed'` — a `dynamic` field has no currency of its
         * own, so its `defaultCurrency` is not read) → the tenant default
         * (`localization.currency`). The mode pair is `CurrencyConfigSchema`
         * in `spec/data`; the amount itself stays a bare number (ADR-0104).
         * Absent on non-monetary columns, which must never render a symbol,
         * and when no step answers, in which case the amount renders as a
         * plain number. Absent, too, on a column that carries
         * `currencyField`: its currency is per row, not per column.
         */
        currency?: string;
        /**
         * [ADR-0144 D2] The PER-ROW currency of a measure column over a
         * `currencyMode: 'record'` amount: the `name` of another column of
         * this answer — the dimension that groups by the amount's code field
         * (`currencyConfig.currencyField`) — whose value in each row of `rows`
         * (and of each `totals` entry that groups by it) is that row's ISO
         * 4217 code. A renderer formats `row[name]` in the currency
         * `row[currencyField]`.
         *
         * A record-mode amount holds one currency per record, so no single
         * `currency` can describe its column: when this key is present
         * `currency` is absent. The amount stays a bare number (ADR-0104 D1),
         * and a measure-level `currency` over it is refused at compile. A
         * `sum` / `avg` / `min` / `max` over such an amount is refused unless
         * the query groups by its code field, so every grouped answer carries
         * this column. A `count` / `count_distinct` over the amount reads no
         * amount and carries neither key, grouped or not.
         *
         * Present only on a measure column of a `queryDataset` answer, its
         * `__compare` column included; absent on dimension columns, on
         * derived measures and on a `query` (cube) answer.
         */
        currencyField?: string;
        /**
         * The column's percent SCALE, when it is a percentage: `fraction` for a
         * 0–1 ratio (`1` ⇒ "100%"), `whole` for percentage points (`1` ⇒ "1%").
         * Resolved from metadata — a `derived: { op: 'ratio' }` measure is a
         * fraction by definition, and a measure over a `percent` field inherits
         * that field's scale (see `percentScaleOf` in `spec/data`). Absent when
         * the column is not a percentage; renderers that receive it must scale
         * by it instead of guessing from the value (objectui#3136).
         */
        percentScale?: PercentScale;
        /**
         * #14492 — the closed aggregate discriminator for a measure column whose
         * display name is the SERVER's built-in default rather than an author's
         * text. Present exactly when the dataset measure behind the column
         * declares an `aggregate` and NO `label`: the producer then has nothing
         * but the aggregate to name the column by, so it says which aggregate
         * that is (`count` for the seeded / auto-derived `count` measure) and a
         * renderer may substitute its own localized name for it — objectui keys
         * a locale lookup on this value (its `report.aggregate.*` family) and
         * falls back to `label`, then `name`. Absent whenever the author declared
         * a label (a plain string OR an inline locale map, even one with no entry
         * for the request locale — an author's text is never re-labelled by a
         * consumer), and absent on dimension columns and derived measures.
         * Reuses `AggregationFunction` (data/query.zod.ts), the one closed
         * aggregate vocabulary; no second spelling.
         */
        builtinAggregate?: AggregationFunction;
        /**
         * The aggregate the measure column carries — the dataset measure's own
         * `aggregate`, stated whether or not the author declared a `label`.
         * `builtinAggregate` answers "is this header the server's default?";
         * this answers "what kind of number is this?", which a renderer needs
         * whatever the header says: a `count` is a whole number, so a chart
         * axis over it takes integer ticks, while a `sum` or `avg` may be
         * fractional.
         *
         * Present on every measure column of a `queryDataset` answer — the live
         * query and the draft-data preview, which share one column-description
         * seam — whose dataset measure declares an `aggregate`, the measure's
         * `__compare` column included (the same aggregate over the shifted
         * window). Absent on dimension columns and on derived measures, which
         * combine other measures and have no single aggregate (a `derived`
         * measure's stray `aggregate` is ignored at compile time and is not
         * stated here either), and absent on a `query` (cube) answer. Reuses
         * `AggregationFunction`, the one closed aggregate vocabulary.
         */
        aggregate?: AggregationFunction;
        /**
         * The display name of a DIMENSION column's null bucket: the dataset
         * dimension's `nullLabel` (`DatasetDimensionSchema`), resolved to a
         * string at the request locale by the same `I18nLabel` resolver as
         * `label`. A renderer that buckets the column's null values draws
         * them under this name instead of its own default (`'(None)'`).
         *
         * Present only on a dimension column of a `queryDataset` answer whose
         * dataset dimension declares a `nullLabel` that resolves; absent
         * otherwise, on every measure column, and on a `query` (cube) answer.
         * Display copy only: it never changes which rows fall in the bucket.
         */
        nullLabel?: string;
        /**
         * [#26602] Which direction of change is good news for a MEASURE column:
         * the dataset measure's `polarity` (`DatasetMeasureSchema`), relayed as
         * declared by the column-description seam, the measure's `__compare`
         * column included. A renderer colours a period-over-period delta by
         * it: `higher` draws a rise good and a fall bad, `lower` the reverse,
         * `neutral` neither.
         *
         * Present only on a measure column of a `queryDataset` answer whose
         * dataset measure declares one; absent otherwise, on every dimension
         * column, and on a `query` (cube) answer. Absent reads as a rise drawn
         * good, the colouring every delta had before the key existed.
         */
        polarity?: DatasetMeasurePolarity;
    }>;
    /** Generated SQL (if available) */
    sql?: string;
    /**
     * Marginal aggregates — one entry per `DatasetSelection.totals` grouping,
     * in request order. Each entry's rows carry the grouping's dimension
     * columns plus the same measure columns as `rows`, computed with the
     * measure's true aggregate over the underlying data (never re-derived
     * from bucketed values). The grand-total grouping (`[]`) yields a single
     * dimensionless row.
     */
    totals?: Array<{
        /** The dimension subset this marginal was grouped by ([] = grand total). */
        dimensions: string[];
        rows: Record<string, unknown>[];
        /**
         * The selected measures this total has no number for, and why: their
         * cells are `null` in every row of the entry, the comparison included.
         * `unit`: a quantity whose unit is each record's own (`unitMode:
         * 'record'`), in a total that does not group by the unit. `currency`:
         * the same for an amount (`currencyMode: 'record'`). A derived measure
         * over such a measure is named too. It follows from the declaration, not
         * from the records, so it stands even when they all hold one unit.
         * Absent when every measure has its number.
         */
        notAdded?: Record<string, 'unit' | 'currency'>;
    }>;
    /**
     * The base object of the dataset the answer was computed from: the
     * dataset's own `object` (`DatasetSchema.object`, its FROM), by machine
     * name. A consumer keys two things on it — refreshing when that object's
     * records change, and drilling a clicked value into those records.
     *
     * The contract, for `queryDataset`: EVERY dataset answer must carry it,
     * whatever dimensions are selected and whether or not rows came back — a
     * dimension-less KPI answer and a zero-row answer included. It names the
     * answer's subject, so it does not depend on the selection having a
     * drillable dimension.
     *
     * Absent on a `query` (cube) answer, which has no dataset behind it.
     */
    object?: string;

    // ── Drill-through sidecars (ADR-0021 D2) ────────────────────────────────
    // Eight keys a `queryDataset` answer carries so a host can drill a clicked
    // number back to the records behind it: four for the bucket,
    // `compareDrillRanges` for the bucket's comparison, `balanceDrillRanges`
    // and `balanceDrillTotals` for a balance measure, and `drillScopes` for the
    // measure. Each is set only on a drillable answer, by the conditions stated
    // per member; none is set on a `query` (cube) answer, on an answer with no rows, or on a draft-preview answer
    // computed over pending seed rows (`previewDrafts`).

    /**
     * Each equality-drillable dimension the answer is grouped by: dimension
     * NAME → that dataset dimension's own `field` (a base-object field, or a
     * `relationship.field` path, as the dataset declares it). A host builds an
     * exact-match drill filter on these field names; the rows carry only
     * dimension names.
     *
     * Set only on a `queryDataset` answer that has rows and whose selection
     * groups by at least one dimension with a `field` that is not
     * `type: 'date'`. A date bucket cannot be exact-matched, so a date
     * dimension is never listed here; its drill scope is `drillRanges`.
     */
    dimensionFields?: Record<string, string>;
    /**
     * The RAW grouped value behind each row, aligned to `rows` by index:
     * `drillRawRows[i]` maps each `dimensionFields` dimension NAME → the stored
     * value `rows[i]` was grouped by (a select option's value, a lookup's
     * record id), captured before dimension label resolution rewrites
     * `rows[i][dim]` to its display label. An exact-match drill filter is
     * built from these values, not from the labels in `rows`.
     *
     * Set exactly when `dimensionFields` is.
     */
    drillRawRows?: Array<Record<string, unknown>>;
    /**
     * The totals-side companion to `drillRawRows`: `drillRawTotals[i]` aligns
     * to `totals[i]` and `drillRawTotals[i][j]` to `totals[i].rows[j]`. Each
     * map holds the raw grouped value of the `dimensionFields` dimensions that
     * grouping groups by, captured in the same pass, so the grand-total
     * grouping (`[]`) yields an empty map per row.
     *
     * Set only when `dimensionFields` is and the answer carries at least one
     * `totals` grouping.
     */
    drillRawTotals?: Array<Array<Record<string, unknown>>>;
    /**
     * The half-open range `[gte, lt)` each row's records fall in on a date
     * field, aligned to `rows` by index: `drillRanges[i]` maps date dimension
     * NAME → `{ field, gte, lt }`, `field` being that dimension's `field`. A
     * drill list filters `field` by every entry, so it lists the records the
     * row counted.
     *
     * Two things bound a row on a date field. A time bucket ("2026-Q2") groups
     * a span of records, so it drills by range rather than by the equality
     * `drillRawRows` carries; its entry is the span the bucket covers. A date
     * grouped with no granularity holds one stored value per row, and its entry
     * is that value's own: the day on a `date` field, the millisecond on a
     * `datetime` one. A
     * `selection.timeDimensions[].dateRange` window filters every row, so its
     * dimension gets an entry on every row: the window the query filtered by,
     * a preset as resolved in the reference timezone, an explicit `[a, b]`
     * with a bare-day `b` running to the start of the next day, each bare
     * day starting, on a `datetime` field, where that day starts in the
     * reference timezone. When the
     * windowed field is also a bucket's field, the bucket's entry is narrowed
     * to the part inside the window (an edge bucket can be wider than it),
     * and the window gets no entry of its own.
     *
     * `gte` and `lt` are `YYYY-MM-DD` calendar days, except for a dimension
     * whose source field is `datetime`: those are ISO-8601 instants, a
     * bucket's at the start of a day in the reference timezone (the selection's
     * `timezone`, else the request's, else UTC). A row whose value on a grouped
     * date is `null` gets no entry for it: its records are the ones with no
     * value in that field, and a host lists them so, or offers no list. A
     * grouped date with no entry and a value cannot be stated, and ⛔ a list
     * without it holds more records than the row counted. A window with no exact half-open spelling
     * gets no entry: an explicit end that is an instant, or one on the last
     * supported day.
     *
     * Set only on a `queryDataset` answer that has rows and whose selection
     * groups by at least one `type: 'date'` dimension with a `field`, or
     * carries a `dateRange` on a dimension with a `field`. Such a
     * dimension is left out when its source field is neither `date` nor
     * `datetime` (or its type is unknown) and it is grouped with no granularity
     * (the selection's, else the dimension's `dateGranularity`) or the
     * reference timezone is not UTC. Independent of `dimensionFields`: a date-only grouping carries
     * `drillRanges` and none of the equality sidecars.
     */
    drillRanges?: Array<Record<string, { field: string; gte: string; lt: string }>>;
    /**
     * [#45463] The ranges behind a row's `<measure>__compare` numbers, aligned
     * to `rows` by index and shaped as {@link drillRanges}: which records the
     * `selection.compareTo` pass counted for that row.
     *
     * On the dimension `compareTo` compares, the entry is the shifted window,
     * and when that dimension is a time bucket of the grid, the bucket the
     * comparison counted cut by that window: a row at `2026-02` compared with
     * the previous year carries February 2025. Every other bucket and window
     * is the row's own, as in `drillRanges`.
     *
     * A drill on a `__compare` number lists the equality dimensions AND these
     * ranges AND the base measure's `drillScopes` entry AND the request's
     * `runtimeFilter`. They take the place of `drillRanges`, and of the date
     * windows a host sent as `timeDimensions`: ANDing the current window with
     * the compared one would list nothing.
     *
     * An entry is `{}` when the comparison counted nothing for the row, which
     * offers no drill. Set only on a `queryDataset` answer that has rows and a
     * `selection.compareTo`, and only when every window the comparison ran in
     * has an exact range. Absent when one has none (as in `drillRanges`), when
     * the compared dimension is grouped without a granularity (its groups are
     * not lined up with the comparison's), and on a draft-preview answer.
     */
    compareDrillRanges?: Array<Record<string, { field: string; gte: string; lt: string }>>;
    /**
     * [#46444] The ranges behind the numbers of BALANCE measures
     * (`DatasetMeasure.balance`), aligned to `rows` by index: measure column
     * (a `<measure>__compare` column included) → date dimension name → the
     * records that number read. A balance reads everything up to one end of
     * the period, so {@link drillRanges}, one range per row for every measure,
     * cannot state it.
     *
     * A range has no lower bound. `lt` is the exclusive upper bound, spelled as
     * in `drillRanges`; without it every record that has a date is meant (a
     * period with a start and no end).
     *
     * A drill on a balance number lists the equality dimensions AND these
     * ranges AND the measure's `drillScopes` entry AND the request's
     * `runtimeFilter` LESS its bounds on `field` (at the top level and under
     * `$and`): those are the period, which these ranges replace. They likewise
     * take the place of the row's `drillRanges` entry on that field and of the
     * date window a host sent as `timeDimensions`. An empty map means that no
     * period was chosen: every record of the row.
     *
     * A balance column is LEFT OUT of a row's map when no range states its
     * records, and its number offers no drill. When no row states one, the
     * measure is left out of `drillScopes` too: nothing lies before a period with no
     * start, the period starts after a bound (`$gt`) or ends at an instant, or
     * its date is on a related record.
     *
     * Where the grid is split by the balance's own date, each row reads to the
     * end (or the start) of its own bucket, cut by the period, and its range
     * says so. The row of undated records has no balance and no range,
     * while the measure keeps its `drillScopes` entry for the other rows: a
     * balance column missing from a row's own map offers no drill on that row.
     * Set only on a `queryDataset` answer that has rows and selects a balance
     * measure; absent on a draft-preview answer.
     */
    balanceDrillRanges?: Array<Record<string, Record<string, { field: string; lt?: string }>>>;
    /**
     * [#46472] {@link balanceDrillRanges} for `totals`: entry `[i][j]` aligns to
     * `totals[i].rows[j]`. A total that leaves the balance's date out reads to
     * that end of the whole period (`start`: before it, `end`: through it), which no row of a grid split by that date
     * does, so a drill on a total lists by this and never by the ranges of a row
     * under it. Set when `balanceDrillRanges` is and the answer carries `totals`.
     */
    balanceDrillTotals?: Array<Array<Record<string, Record<string, { field: string; lt?: string }>>>>;
    /**
     * [#30526] The per-MEASURE drill scope: each selected measure NAME → the
     * list filter, on `object`, that selects the records that measure
     * aggregates. A number is computed under three filters at once: the
     * dataset's own `filter`, the measure's own `filter`, and the request's
     * `runtimeFilter` (a widget's filter). The host holds only the last one
     * and has no read of the dataset definition (ADR-0021 D2: the server
     * answers the drill bounds), so this member states the other two:
     *
     * - the dataset's `filter` AND the measure's `filter`, each `{token}`
     *   resolved at the instant the query resolved it;
     * - AND, for a measure that aggregates a `field`, that field holding a
     *   value (`{ field: { $null: false } }`), since every aggregate skips an
     *   empty value (a `count` over a field counts the records where it is
     *   set); for a duration measure, both of its instants;
     * - `{}` when none of these applies (a `count` over rows on a dataset
     *   with no `filter`).
     *
     * A drill lists the clicked bucket (`dimensionFields` / `drillRawRows`
     * or `drillRawTotals`, and `drillRanges`) AND the request's
     * `runtimeFilter` AND this scope, which is the set of records the clicked
     * number counted.
     *
     * A measure is LEFT OUT when no list filter on `object` can select its
     * records, and a measure left out offers no drill: a derived measure
     * (it combines other measures, so it has no record set of its own), and a
     * measure whose scope holds a relationship path that the nested-relation
     * form cannot say: one under `$not`, one compared with a `$field`
     * reference, a dotted `$field` reference, one under `$or` beside a branch
     * that does not need the same related record, or one through a relationship
     * that holds several records. Every other path
     * (`account.region`, as a filter key or as the measure's own field) is
     * answered in that form (`{ account: { region: 'emea' } }`), because the
     * record list serves it and refuses a dotted key.
     * Keyed by the selection's measure names, so a `<measure>__compare`
     * column has no entry: its records lie in another window, and its base
     * measure's entry with {@link compareDrillRanges} selects them.
     *
     * Set on every `queryDataset` answer that has rows, `{}` included when no
     * selected measure has a scope; absent on a `query` (cube) answer, on an
     * answer with no rows, and on a draft-preview answer, like the other
     * drill sidecars.
     */
    drillScopes?: Record<string, FilterCondition>;
}

/**
 * Cube metadata for discovery — the projection `GET /analytics/meta` serves.
 *
 * `description` (on the cube and on each member) and a measure's `format` are
 * copied from the cube definition when it declares them and absent when it
 * does not; `packages/spec/src/api/analytics.zod.ts#AnalyticsMetadataResponseSchema`
 * declares the same shape and `packages/spec/src/api/analytics.test.ts` binds
 * the two at compile time.
 */
export interface CubeMeta {
    /** Cube name */
    name: string;
    /** Human-readable title */
    title?: string;
    /** The cube definition's `description` */
    description?: string;
    /** Available measures */
    measures: Array<{
        name: string;
        type: string;
        title?: string;
        /** The measure definition's `description` */
        description?: string;
        /** The measure definition's `format` */
        format?: string;
    }>;
    /** Available dimensions */
    dimensions: Array<{
        name: string;
        type: string;
        title?: string;
        /** The dimension definition's `description` */
        description?: string;
    }>;
}

/**
 * Compare-to directive (ADR-0021): runs a time-shifted second query and
 * attaches `<measure>__compare` columns to each row.
 *
 * [#17551] Re-exported from the zod source (`DatasetCompareToSchema`,
 * api/analytics.zod.ts) instead of a hand-written interface — the same move
 * `AnalyticsQuery` above made for the same reason, taken here BEFORE a mirror
 * could drift rather than after. The members are unchanged: `kind` is the
 * closed pair the executor implements and `dimension` is optional and
 * resolved by that executor.
 */
export type { DatasetCompareTo } from '../api/analytics.zod.js';

/**
 * A presentation's selection against a dataset (ADR-0021). Report/dashboard
 * widgets bind to a dataset and pick dimensions/measures BY NAME; this is the
 * wire shape a preview/query endpoint posts.
 *
 * [#17551, ruled] Re-exported from the zod source (`DatasetSelectionSchema`,
 * api/analytics.zod.ts). It was a hand-written interface here, which is why
 * four of its eleven members — `runtimeFilter`, `dateGranularity`,
 * `compareTo`, `totals` — were published and enforced by nothing on the
 * wire: `POST /analytics/dataset/query` could only door the seven whose
 * declarations coincided with `AnalyticsQuery`'s, and the rest travelled into
 * the executor unrefused (#17550 is the measured consequence). The schema is a
 * transcription of the text this interface already published; the members, their
 * types and their documentation live there now, in ONE place, and this name is
 * that declaration re-exported — ⛔ never a second declaration beside it.
 */
export type { DatasetSelection } from '../api/analytics.zod.js';

export interface IAnalyticsService {
    /**
     * Execute an analytical query
     * @param query - The analytics query definition
     * @param context - The caller's ExecutionContext (tenant, user, roles). Used
     *   to compute the per-request tenant/RLS read scope for the raw-SQL path
     *   (ADR-0021 D-C). Optional for backward-compat and in-memory/dev use, but
     *   REQUIRED for multi-tenant isolation on cross-object queries.
     * @returns Query results with rows and field metadata
     */
    query(query: AnalyticsQuery, context?: ExecutionContext): Promise<AnalyticsResult>;

    /**
     * Get available cube metadata for discovery. Cubes declared
     * `public: false` are omitted, whether listed or asked for by name.
     * @param cubeName - Optional cube name to filter (returns every cube not
     *   declared `public: false` if omitted)
     * @returns Array of cube metadata definitions
     */
    getMeta(cubeName?: string): Promise<CubeMeta[]>;

    /**
     * Generate SQL for a query without executing it (dry-run)
     * @param query - The analytics query definition
     * @param context - The caller's ExecutionContext (see {@link query}).
     * @returns Generated SQL string and parameters
     */
    generateSql?(query: AnalyticsQuery, context?: ExecutionContext): Promise<{ sql: string; params: unknown[] }>;

    /**
     * Execute a semantic-layer `dataset` (ADR-0021): compile it to the Cube
     * runtime, then run the presentation's `selection` (dimensions/measures by
     * name, runtime filter, compareTo) — returning chart-ready rows. The
     * `dataset` may be a saved definition or an inline draft (Studio preview).
     *
     * Optional: implementations that only support raw cube queries may omit it;
     * callers should feature-detect (`typeof svc.queryDataset === 'function'`).
     *
     * @param dataset - The dataset definition (saved or inline draft).
     * @param selection - Dimensions/measures to project + runtime directives.
     * @param context - The request's ExecutionContext (tenant/RLS, see {@link query}).
     * @param options - ADR-0037 P3: `previewDrafts` evaluates the selection over
     *   the base object's PENDING seed-draft rows (when one exists) so a draft
     *   preview charts real numbers before publish. Same principal, reads only;
     *   implementations without draft support ignore it.
     */
    queryDataset?(
        dataset: Dataset,
        selection: DatasetSelection,
        context?: ExecutionContext,
        options?: { previewDrafts?: boolean },
    ): Promise<AnalyticsResult>;
}

// ==========================================
// Strategy Pattern Contracts
// ==========================================

/**
 * Analytics execution-path capability descriptor.
 *
 * Used by the strategy chain to decide at runtime which execution path
 * is available for a given cube / object.
 *
 * [#4538] Renamed from `DriverCapabilities`: that name belongs to the data
 * domain's driver feature-flag record (`DriverCapabilitiesSchema`,
 * data/driver.zod.ts — what every `IDataDriver.supports` declares), a
 * genuinely different concept that was squatting behind the same name on
 * this entry. This trio answers one narrow question — which analytics
 * execution path can serve a cube — and now says so in its name.
 */
export interface AnalyticsDriverCapabilities {
    /** Driver supports native SQL execution (e.g. Postgres, MySQL, SQLite). */
    nativeSql: boolean;
    /** Driver supports ObjectQL aggregate() operations. */
    objectqlAggregate: boolean;
    /** Driver is an in-memory implementation (dev/test only). */
    inMemory: boolean;
}

/**
 * Context passed to every strategy so it can access shared infrastructure.
 */
export interface StrategyContext {
    /** Resolve a cube definition by name. */
    getCube(name: string): Cube | undefined;
    /** Probe driver capabilities for the object backing a cube. */
    queryCapabilities(cubeName: string): AnalyticsDriverCapabilities;
    /**
     * Execute a raw SQL string on the driver that owns `objectName`.
     * Only available when `nativeSql` capability is true.
     */
    executeRawSql?(objectName: string, sql: string, params: unknown[]): Promise<Record<string, unknown>[]>;
    /**
     * Execute an ObjectQL aggregate query.
     * Only available when `objectqlAggregate` capability is true.
     */
    executeAggregate?(objectName: string, options: {
        groupBy?: string[];
        /**
         * One entry per aggregate to compute. `filter` (#10576, the contract
         * half of #10413's ruling) is a per-aggregation predicate over the
         * SOURCE rows — SQL `FILTER (WHERE …)` semantics — so a strategy can
         * lower a measure-scoped filter (`stage: 'closed_won'`) into the one
         * aggregation it belongs to instead of dropping it (the #10413 silent
         * drop) or scoping the WHOLE call via the sibling `filter` below.
         * Bridges forward it to `engine.aggregate`'s `aggregations[].filter`
         * (`AggregationNodeSchema.filter`), which the engine honours on every
         * driver by lowering in memory when the driver has no native
         * conditional aggregation.
         *
         * `method` is the engine's own closed vocabulary
         * (`AggregationFunction`, data/query.zod.ts) — the same slot
         * `engine.aggregate`'s `aggregations[].function` declares. It was
         * `string` until #12776; the bridge's runtime parse-and-refuse
         * (#11833) stays as defence in depth behind this compile-time check.
         */
        aggregations?: Array<{ field: string; method: AggregationFunction; alias: string; filter?: FilterCondition }>;
        filter?: Record<string, unknown>;
        /**
         * Reference timezone (IANA name) for date bucketing (ADR-0053 Phase 2).
         * Forwarded to the engine so `groupBy` items with a `dateGranularity`
         * bucket on that zone's calendar days. Unset / `'UTC'` keeps the UTC
         * fast path.
         */
        timezone?: string;
        /**
         * ADR-0021 D-C (#3602) — the request's ExecutionContext, forwarded to
         * `engine.aggregate` (`BaseEngineOptions.context`) so the ENGINE's own
         * middleware chain scopes the read.
         *
         * This is the second belt, independent of {@link StrategyContext.getReadScope}.
         * The two resolve scope through different paths — this one through the
         * engine's middleware (`mergeReadContext` → RLS/sharing injection into
         * `opCtx.ast.where`), `getReadScope` through `security.getReadFilter` at
         * the analytics layer — and both are kept on purpose:
         *
         * - Without this, a strategy that forgets to call `getReadScope` runs
         *   completely unscoped. That is exactly how #3597 happened, and the
         *   context-less bridge is what let it through: with no principal on the
         *   operation, the security middleware's fall-open skipped its own RLS
         *   injection, so BOTH belts were off at once.
         * - Without `getReadScope`, deployments that do not install
         *   plugin-security have no engine-side RLS at all — the analytics layer
         *   is their only belt.
         *
         * Optional because a bridge to a non-ObjectQL backend may have nowhere
         * to put it; the `@objectstack/service-analytics` auto-bridge always
         * forwards it.
         */
        context?: ExecutionContext;
    }): Promise<Record<string, unknown>[]>;
    /**
     * Fallback analytics service, asked when no strategy can answer.
     */
    fallbackService?: {
        query(query: AnalyticsQuery): Promise<AnalyticsResult>;
        getMeta(cubeName?: string): Promise<CubeMeta[]>;
        generateSql?(query: AnalyticsQuery): Promise<{ sql: string; params: unknown[] }>;
    };

    /**
     * ADR-0021 D-C (#3602) — the ExecutionContext of the request being served
     * (tenant, user, roles, transaction).
     *
     * Bound per call by the `IAnalyticsService` implementation from the
     * `context` argument of `query()` / `generateSql()` / `queryDataset()`.
     * Strategies forward it to `executeAggregate` so the engine's middleware
     * chain can apply its own RLS — the depth-in-defense layer beneath
     * {@link StrategyContext.getReadScope}, which only works if every strategy
     * remembers to call it (#3597 is what happens when one does not).
     *
     * `undefined` means the caller supplied no context (in-memory/dev use, or a
     * system-internal query). It does NOT mean "unrestricted": the analytics
     * layer's own scoping still applies, and the engine treats a context-less
     * operation per its own policy.
     */
    context?: ExecutionContext;

    /**
     * ADR-0021 D-C — per-object read scope (RLS + tenant isolation).
     *
     * Returns the security predicate that MUST be ANDed into the query for the
     * given object, as a canonical Mongo-style `FilterCondition` (exactly what
     * the `RLSCompiler` emits). The strategy compiles it to alias-qualified,
     * parameterized SQL and injects it for the base table AND every joined
     * object, closing the raw-SQL bypass at `engine.ts` (`execute()` does not
     * thread tenant scope on its own).
     *
     * This hook is bound to the current request's `ExecutionContext` by the
     * `IAnalyticsService` implementation (see `query(query, context)`), so the
     * provider already knows the active tenant when it is called.
     *
     * @example
     * ```ts
     * getReadScope: (obj) => ({ organization_id: tenantId })
     * ```
     *
     * Returning `undefined`/`null` means "no scope for this object" (e.g. a
     * global control-plane table). When this hook is absent entirely the
     * strategy runs unscoped — callers that require isolation MUST provide it.
     */
    getReadScope?(objectName: string): FilterCondition | null | undefined;

    /**
     * ADR-0021 D-C — join allowlist. Returns the set of relationship aliases the
     * dataset behind `cubeName` explicitly declared via `include`. The strategy
     * REJECTS any join whose alias is not in this set (v1 only joins along
     * declared relationships). Returning `undefined` disables the check (legacy
     * Cube definitions that pre-date datasets).
     */
    getAllowedRelationships?(cubeName: string): Set<string> | undefined;

    /**
     * Coerce a filter comparand to the storage form of a temporal column on the
     * object backing the query, so a relative-date / ISO-string value (e.g. the
     * `{12_months_ago}` dashboard token expanded to `"2025-06-18"`) compares
     * correctly against the column on the active driver.
     *
     * Why this exists: `NativeSQLStrategy` compiles a raw `SELECT … WHERE col >= $N`
     * and binds the value directly, bypassing the driver's own CRUD coercion. Under
     * the better-sqlite3 driver a `Field.datetime` column is stored as an INTEGER
     * epoch (ms), so `col >= '2025-06-18'` is a TEXT-vs-INTEGER affinity compare
     * that is *always false* → empty result (the silent "No rows" bug). This hook
     * lets the strategy ask the driver for the storage-correct value instead.
     *
     * Driver/dialect correctness lives entirely behind this hook (single source of
     * truth = the driver):
     *   - SQLite `Field.datetime`           → epoch milliseconds (number).
     *   - `Field.date` (any dialect)        → `YYYY-MM-DD` text.
     *   - native-timestamp dialects (Postgres/MySQL) and non-temporal fields →
     *     the value is returned UNCHANGED, so the already-correct text/timestamp
     *     comparison is preserved and Postgres is never given an epoch integer.
     *
     * When the hook is absent (legacy wiring, non-SQL drivers) the strategy binds
     * the value as-is — exactly today's behaviour — so it is purely additive.
     *
     * @param objectName Logical object / table backing the cube.
     * @param fieldName  Bare column name the filter targets.
     * @param value      The stringified comparand from the normalized filter.
     */
    coerceTemporalFilterValue?(objectName: string, fieldName: string, value: unknown): unknown;

    /**
     * The companion of {@link StrategyContext.coerceTemporalFilterValue} for the
     * LEFT side of the same comparison: given the SQL the strategy was going to
     * emit for the column (an already-quoted, possibly alias-qualified reference),
     * return the SQL it must emit instead so the column reads in the same storage
     * form the coerced comparand is in.
     *
     * Why coercing the value alone is not enough: a SQLite `Field.datetime` column
     * is MIXED-form in practice. A JS `Date` binds as an INTEGER epoch, but a REST
     * / JSON write carries an ISO string (JSON has no `Date`) and a `NOW()` default
     * — including the platform's own `created_at` / `updated_at` stamps — lands as
     * ISO TEXT. Coercing the comparand to epoch ms therefore fixes the INTEGER rows
     * and breaks the TEXT ones, which is why a dashboard `dateRange: last_30_days`
     * still read 0 while the rows existed (#3912). The driver answers with an
     * expression that normalises whatever is stored, so both halves match.
     *
     * Everything else — `Field.date`, native-timestamp dialects, non-temporal
     * columns — gets `columnSql` back verbatim, and when the hook is absent the
     * strategy emits the bare column exactly as before, so it is purely additive.
     *
     * @param objectName Logical object / table backing the cube.
     * @param fieldName  Bare column name the filter targets.
     * @param columnSql  The SQL reference the strategy resolved for that column.
     */
    coerceTemporalFilterColumn?(objectName: string, fieldName: string, columnSql: string): string;

    /**
     * ADR-0062 D6 — is `objectName` a federated (external-datasource) object?
     *
     * The `NativeSQLStrategy` compiles its own `FROM "<object>"` and column
     * references, which bypass the driver's physical-table resolution and so
     * would query the WRONG table for a federated object whose `external.remoteName`
     * / `remoteSchema` / `columnMap` differ from the logical object/field names.
     * Until native-SQL learns the driver's physical resolution, the strategy
     * DECLINES external objects (see its `canHandle`), so they fall through to the
     * ObjectQL aggregate path — which routes through the driver's `getBuilder`
     * (honouring `remoteName`/`remoteSchema`, #2138/#2149). This keeps external
     * analytics correct ("reuse the driver's resolution") rather than silently
     * querying the wrong table.
     *
     * Returns `true` for a federated object, `false`/`undefined` otherwise. When
     * the hook is absent (legacy wiring) the strategy assumes non-external —
     * purely additive, no behavior change for managed objects.
     */
    isExternalObject?(objectName: string): boolean;
}

/**
 * AnalyticsStrategy — One link in the priority-ordered strategy chain.
 *
 * Each strategy is responsible for:
 * 1. Determining whether it *can* handle a query (via `canHandle`).
 * 2. Executing the query using its specific driver path.
 * 3. Optionally generating a SQL representation of the query.
 */
export interface AnalyticsStrategy {
    /** Human-readable strategy name (e.g. 'NativeSQLStrategy'). */
    readonly name: string;
    /** Priority (lower = higher priority). P1=10, P2=20, P3=30. */
    readonly priority: number;

    /**
     * Return `true` if this strategy can handle the given query in the
     * current runtime context (driver capabilities, cube availability, etc.).
     */
    canHandle(query: AnalyticsQuery, ctx: StrategyContext): boolean;

    /**
     * Execute the analytical query.
     * Called only when `canHandle` returned `true`.
     */
    execute(query: AnalyticsQuery, ctx: StrategyContext): Promise<AnalyticsResult>;

    /**
     * Generate a SQL representation without executing.
     * Called only when `canHandle` returned `true`.
     */
    generateSql(query: AnalyticsQuery, ctx: StrategyContext): Promise<{ sql: string; params: unknown[] }>;
}
