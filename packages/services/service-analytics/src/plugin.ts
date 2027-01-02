// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { JsonColumnFieldClass, Plugin, PluginContext } from '@objectstack/core';
import { isFederatedObject, registryObjectPackageDisabled } from '@objectstack/core';
import type { Cube, FilterCondition } from '@objectstack/spec/data';
import { AggregationFunction, isVirtualSearchField, referenceTargetOf, resolveFieldScale } from '@objectstack/spec/data';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { IAnalyticsService, IDataDriver, IDataEngine, IObjectQLEngine, II18nService } from '@objectstack/spec/contracts';
import { translateObject, type ObjectFieldLike, type ObjectLike } from '@objectstack/spec/system';
import { readerTranslation, type ReaderTranslation } from '@objectstack/types';
import { AnalyticsService } from './analytics-service.js';
import type { AnalyticsServiceConfig } from './analytics-service.js';
import type { AnalyticsDriverCapabilities } from './strategies/types.js';
import {
  ORGANIZATION_UNIT_GROUPS,
  ORGANIZATION_UNIT_OBJECT,
  organizationUnitLabelsOf,
  pickDisplayField,
  type DimensionLabelDeps,
} from './dimension-labels.js';
import {
  assertReadScopeAdmittedByEngine,
  assertReadScopeCannotVacate,
  assertReadScopeComparandsRunnable,
  READ_SCOPE_FIXED_READ_LEAF_BRANDS,
  fixedReadLeafRefusalSinkOf,
  assertReadScopePlaceholdersResolvable,
} from './read-scope-sql.js';
import { readScopeUnresolvedError } from './read-scope-refusal.js';
import { readAdmissionUnresolvedError, type ObjectReadAdmissionProvider } from './read-admission.js';
import { keyedAsGiven } from './strategies/related-record-key.js';
import { createReferenceValueReader } from './filter-reference-values.js';
import { createDeclaredReferenceNameReader } from './declared-reference-names.js';
// [#16206] The narrowing from a driver's FOUR-name `dialectName` to the THREE
// this package's config hook declares — see the bridge below.
import { asAcceptedSqlDialect, type AcceptedSqlDialect } from './text-match-sql.js';

/**
 * The slice of the DECLARED engine contracts this plugin's auto-bridges
 * consume, derived from `IDataEngine` / `IObjectQLEngine` instead of being
 * re-declared structurally (#4251 B3, extending #11493's ruling and the
 * datasource half of #11833 that landed as PR #12011).
 *
 * A consumer-local structural re-declaration meets no compiler on the PRODUCER
 * side, so engine-surface drift lands here silently. This seam carried exactly
 * that: the hand-written `aggregate` declared `aggregations[].function` as
 * `string` where the contract declares a six-value enum, and nothing compiled
 * the two against each other.
 *
 * Three of these members could not be named from a contract until commit 8425c17cc
 * landed the #11833 ruling: `resolveEffectiveDatasource` and
 * `getDriverForObject` (fork 1, declared OPTIONAL exactly so seams like this
 * one keep degrading), and `getObject`'s structured `ServiceObject` return
 * (fork 3, which used to be `unknown`). Before those, the structural type was
 * the only way to name them at all.
 *
 * ## Optionality is load-bearing, and this preserves the profile exactly
 *
 * `aggregate` stays REQUIRED, as the hand-written type had it: it is the
 * member a `'data'` service must expose for this bridge to exist, and the
 * runtime `typeof svc.aggregate === 'function'` probe below is what decides
 * whether a registered service qualifies.
 *
 * Everything else stays OPTIONAL. A lightweight kernel can register a `'data'`
 * service with no raw-SQL escape hatch, no datasource registry and no schema
 * registry; the `engine?.x` / `typeof … === 'function'` probes below are the
 * other half of that graceful-degradation contract. `getObject` is REQUIRED on
 * `IObjectQLEngine`, so the `Partial<>` around it is not decoration — it is
 * what keeps this seam usable against an engine that is not ObjectQL.
 * `judgeFilter` (#20157) is optional on the contract itself, by ruling, and
 * the auto-bridge probes it the same way. So are `hasObjectMiddleware`
 * (#21080) and `fixedReadLeafClassOf` (ADR-0155 D4, #35946), whose absence
 * the bridges below read as "cannot say".
 */
/** One bridged `executeAggregate` call's input (the plugin option's own declaration). */
type BridgedAggregateInput = Parameters<NonNullable<AnalyticsServicePluginOptions['executeAggregate']>>[1];

/**
 * [relation group join] The data engine's read-option key for a relation
 * group request: objectql's `RELATION_GROUP_BY` (`relation-group-join.ts`),
 * the same `Symbol.for` key — this package does not import the engine at
 * runtime. A symbol, so no wire request can carry one.
 */
const RELATION_GROUP_BY: unique symbol = Symbol.for('objectstack.objectql.relationGroupBy');

/**
 * [order and cut] The data engine's read-option key for an order-and-cut
 * request: objectql's `AGGREGATE_ORDER_CUT` (`aggregate-order-cut.ts`), the
 * same `Symbol.for` key, for the reason `RELATION_GROUP_BY` is spelled here.
 */
const AGGREGATE_ORDER_CUT: unique symbol = Symbol.for('objectstack.objectql.aggregateOrderCut');

type DataEngineLike =
  Pick<IDataEngine, 'aggregate'>
  & Partial<Pick<IDataEngine, 'find' | 'execute' | 'resolveEffectiveDatasource' | 'getDriverForObject'>>
  & Partial<Pick<IObjectQLEngine, 'getObject' | 'judgeFilter' | 'hasObjectMiddleware' | 'fixedReadLeafClassOf' | 'registry'>>;

/**
 * The slice of the `IDataDriver` CONTRACT the analytics layer consumes —
 * `temporalFilterValue` / `temporalFilterColumnSql` are first-class contract
 * members since ADR-0053 D-A2, no longer a duck-typed local invention.
 *
 * Since commit 8425c17cc declared `IDataEngine.getDriverForObject?`, this is the
 * RETURN-side narrowing that member's own docblock prescribes, applied at the
 * two call sites below — not a re-declaration of the member. `Pick<IDataDriver,
 * …>` admits the full contract value, so the engine keeps handing back whatever
 * driver it registered while this seam states the only two members it reads.
 * The runtime `typeof` guards below remain the correct way to consume an
 * optional contract member.
 */
type TemporalDriverSurface = Pick<
  IDataDriver,
  'temporalFilterValue' | 'temporalFilterColumnSql'
>;

/**
 * [#15684] The slice of a SQL driver that NAMES ITS OWN DIALECT — `'sqlite'` /
 * `'postgres'` / `'mysql'` / `'unknown'`, `SqlDriver.dialectName`.
 *
 * Read STRUCTURALLY rather than through `IDataDriver`, unlike
 * {@link TemporalDriverSurface} above, and the difference is deliberate: a
 * dialect is a property of the SQL driver FAMILY (`SqlDriver` and the three
 * drivers that extend it), not of every driver — one that runs no SQL (OData)
 * has no dialect to name, and a contract member it can only answer
 * `undefined` to declares a capability the platform does not have. The runtime
 * `typeof` guard below is what makes the read safe either way, and the value
 * is passed through verbatim: `text-match-sql.ts` normalises an unrecognised
 * name to `'unknown'`, which compiles the `LIKE` these compilers always
 * emitted.
 */
type DialectNamingDriver = { readonly dialectName?: unknown };

/**
 * [#21441] The slice of a SQL driver that renders its OWN date-bucket
 * expression, `SqlDriver.dateBucketSql`. Read structurally, as
 * {@link DialectNamingDriver} is and for the same reason: bucketing SQL is a
 * property of the SQL driver family, not of every driver.
 */
type DateBucketingDriver = {
  dateBucketSql?(objectName: string, field: string, granularity: string, timezone?: string): unknown;
};

/**
 * [#36190] The slice of a SQL driver that names the CLASS of a JSON column on
 * its deployment, `SqlDriver.jsonColumnFieldClass`. Read structurally, as
 * {@link DialectNamingDriver} is and for the same reason: which columns are
 * JSON on this deployment is a property of the SQL driver family's storage.
 */
type JsonColumnClassifyingDriver = {
  jsonColumnFieldClass?(table: string, field: string): unknown;
};

/**
 * Re-parse a bridge-supplied aggregation `method` as the engine contract's
 * `AggregationFunction` before it is forwarded as `function`, refusing
 * anything else.
 *
 * Both sides now declare the same six-value enum: `IDataEngine.aggregate`'s
 * `aggregations[].function`, and — since #12776 — the analytics strategy
 * contract (`StrategyContext.executeAggregate`) plus the two consumer-local
 * config mirrors this package keeps in lockstep with it (commit aa16721b6). So this
 * parse is DEFENCE IN DEPTH behind a compile-time check, not the only check
 * (#11833).
 *
 * That is a reason to keep it, not to delete it. Types are erased, so the
 * compile-time check proves nothing about the value a caller hands this seam
 * at run time. A cube object that never met `CubeSchema`'s parse no longer
 * reaches it with a non-aggregate type — since #21000 the strategy's resolver
 * refuses that one step earlier (`aggregateOfMeasure`), in the same tier — so
 * what this guards is the bridge itself: any method that arrives here, from
 * whatever produced it, is still parsed before the engine sees it
 * (`aggregate-bridge-function-vocabulary.test.ts` drives both). What the
 * refusal buys is in `plugin.ts`'s forward below and in commit 017130a09: the engine is
 * never handed a `function` no driver declares.
 *
 * Parsing with the spec's OWN enum keeps a single vocabulary — no local
 * literal list to drift, and `AggregationFunction`'s error map already knows
 * the retired `array_agg` / `string_agg` spellings.
 */
function parseEngineAggregateFunction(
  method: AggregationFunction,
  alias: string,
): NonNullable<Parameters<IDataEngine['aggregate']>[1]['aggregations']>[number]['function'] {
  const parsed = AggregationFunction.safeParse(method);
  if (!parsed.success) {
    throw new Error(
      `[Analytics] The aggregate bridge cannot forward the aggregation ` +
      `"${alias}": "${method}" is not one of the engine's aggregate functions ` +
      `(${AggregationFunction.options.join(', ')}). A cube measure whose type ` +
      `names no aggregate is refused earlier, by ObjectQLStrategy; reaching ` +
      `this point means the analytics layer produced a method the engine ` +
      `contract does not declare.`,
    );
  }
  return parsed.data;
}

/**
 * Configuration for AnalyticsServicePlugin.
 */
export interface AnalyticsServicePluginOptions {
  /** Pre-defined cube definitions (from manifest). */
  cubes?: Cube[];
  /**
   * Probe driver capabilities for a given cube.
   * When omitted, defaults to in-memory only.
   */
  queryCapabilities?: (cubeName: string) => AnalyticsDriverCapabilities;
  /**
   * Execute raw SQL on a driver. Enables NativeSQLStrategy.
   */
  executeRawSql?: (objectName: string, sql: string, params: unknown[]) => Promise<Record<string, unknown>[]>;
  /**
   * Execute ObjectQL aggregate. Enables ObjectQLStrategy.
   */
  executeAggregate?: (objectName: string, options: {
    groupBy?: string[];
    /**
     * The CUSTOM bridge's view of the aggregation entries — an app author's
     * own `executeAggregate`, as opposed to the auto-bridge below. Mirrors
     * `StrategyContext.executeAggregate`
     * (`packages/spec/src/contracts/analytics-service.ts`) and must stay in
     * lockstep with it; the two members that lockstep is load-bearing for:
     *
     * - `filter` (#10576, the #10413 contract field) — a custom bridge MUST
     *   forward it to the real engine the same way the auto-bridge does, or a
     *   measure-scoped filter this plugin lowers onto the aggregation
     *   silently never reaches storage.
     * - `method` is the spec's OWN six-value `AggregationFunction`, not
     *   `string`: #12776 narrowed the contract, commit aa16721b6 brought this mirror
     *   back into line. This is the declaration a custom-bridge author types
     *   their handler against, so it is where the compile-time vocabulary
     *   #12776 bought for strategy authors reaches them too.
     */
    aggregations?: Array<{ field: string; method: AggregationFunction; alias: string; filter?: Record<string, unknown> }>;
    filter?: Record<string, unknown>;
    /** Reference timezone (IANA) for date bucketing — ADR-0053 Phase 2. */
    timezone?: string;
    /**
     * ADR-0021 D-C (#3602) — the request's ExecutionContext. A custom bridge
     * MUST forward it to its engine so engine-side RLS applies; dropping it is
     * what made the built-in bridge fall open in #3597.
     */
    context?: ExecutionContext;
  }) => Promise<Record<string, unknown>[]>;
  /**
   * ADR-0021 D-C — context-aware per-object read scope (tenant + RLS). The
   * runtime supplies this from its sharing middleware so the analytics raw-SQL
   * path cannot bypass tenant isolation. Receives the request's ExecutionContext
   * and returns the RLS `FilterCondition` for the object (what `RLSCompiler`
   * emits). When omitted, the plugin auto-bridges to a registered `'security'`
   * service exposing `getReadFilter(object, context)` if one is present.
   */
  getReadScope?: (
    objectName: string,
    context?: ExecutionContext,
  ) =>
    | FilterCondition
    | null
    | undefined
    | Promise<FilterCondition | null | undefined>;
  /**
   * The OBJECT-LEVEL read admission — "may this caller read this object at
   * all". The sibling of {@link AnalyticsServicePluginOptions.getReadScope} and
   * NOT a substitute for it: the scope answers WHICH ROWS and answers
   * `undefined` for a caller with no grant at all, so a door holding only the
   * scope cannot tell "unrestricted" from "not permitted" — which is how the
   * raw-SQL path served a row count for an object whose `/data` door answers
   * 403. When omitted, the plugin auto-bridges to a registered `'security'`
   * service, preferring `canReadObject(object, context)` and falling back to
   * `explain({ object, operation: 'read' }, context).allowed`.
   */
  admitObjectRead?: (
    objectName: string,
    context?: ExecutionContext,
  ) => boolean | Promise<boolean>;
  /**
   * A host's NARROWING of the object-level read admission — composed with the
   * provider this plugin wires ({@link AnalyticsServicePluginOptions.admitObjectRead}
   * when supplied, otherwise the `security` bridge), never a replacement for it.
   *
   * Asked only for an object that provider ADMITS, and the read is admitted
   * only when this answers exactly `true`; so it can refuse a read the
   * plugin's own provider admits and can never admit one it refuses. A host
   * that must narrow per actor scope composes here instead of replacing the
   * provider, and keeps the security verdict underneath its own.
   *
   * Refusals keep the gate's existing envelopes: `false` — or any answer that
   * is not `true` — refuses with `PERMISSION_DENIED` / 403, and a THROW
   * refuses, fail-closed, with `SERVICE_UNAVAILABLE` / 503, because no
   * verdict was reached. When omitted, the plugin's provider is wired as is.
   */
  narrowObjectReadAdmission?: (
    objectName: string,
    context?: ExecutionContext,
  ) => boolean | Promise<boolean>;
  /**
   * ADR-0021 D-C — join allowlist per cube (the dataset's declared `include`).
   * Typically wired from the dataset registry's compiled `allowedRelationships`.
   */
  getAllowedRelationships?: (cubeName: string) => Set<string> | undefined;
  /** Enable debug logging. */
  debug?: boolean;
  /**
   * [#8286] Echo the executed statement back to CALLERS in
   * `AnalyticsResult.sql` (`/api/v1/analytics/query`).
   *
   * Distinct from {@link AnalyticsServicePluginOptions.debug} above, which is
   * server-side log verbosity only: raising log level must never widen what
   * travels to a tenant. Default and rationale live with the service config —
   * see `AnalyticsServiceConfig.debugSql`. Undefined here means "no host
   * choice", which the service resolves to development-only.
   */
  debugSql?: boolean;
}

/**
 * Compose a host's NARROWING over the provider the plugin wired
 * ({@link AnalyticsServicePluginOptions.narrowObjectReadAdmission}).
 *
 * The composition can only refuse more, never admit more: the narrowing is
 * asked only once `base` has admitted — by the same truthiness test the gate
 * (`assertObjectsReadable`) applies to any provider — and it admits only on
 * exactly `true`, so a malformed answer refuses, as the `explain` bridge's
 * `allowed === true` does. A throw from either side is left to propagate, so
 * the gate answers it as it answers any throwing provider: fail-closed,
 * `SERVICE_UNAVAILABLE` / 503.
 */
function composeNarrowedReadAdmission(
  base: ObjectReadAdmissionProvider,
  narrowing: ObjectReadAdmissionProvider,
): ObjectReadAdmissionProvider {
  return async (objectName, context) => {
    if (!(await base(objectName, context))) return false;
    return (await narrowing(objectName, context)) === true;
  };
}

/**
 * AnalyticsServicePlugin — Kernel plugin for multi-driver analytics.
 *
 * Lifecycle:
 * 1. **init** — Creates `AnalyticsService`, registers as `'analytics'` service.
 *    If an existing analytics service is already registered, it is captured as the `fallbackService`.
 * 2. **start** — Triggers `'analytics:ready'` hook so other plugins can
 *    register cubes or extend the service.
 * 3. **destroy** — Cleans up references.
 *
 * @example
 * ```ts
 * import { LiteKernel } from '@objectstack/core';
 * import { AnalyticsServicePlugin } from '@objectstack/service-analytics';
 *
 * const kernel = new LiteKernel();
 * kernel.use(new AnalyticsServicePlugin({
 *   cubes: [ordersCube],
 *   queryCapabilities: (cube) => ({ nativeSql: true, objectqlAggregate: true, inMemory: false }),
 *   executeRawSql: async (obj, sql, params) => pgPool.query(sql, params).then(r => r.rows),
 * }));
 * await kernel.bootstrap();
 *
 * const analytics = kernel.getService<IAnalyticsService>('analytics');
 * const result = await analytics.query({ cube: 'orders', measures: ['orders.count'] });
 * ```
 */
export class AnalyticsServicePlugin implements Plugin {
  name = 'com.objectstack.service-analytics';
  /**
   * Services init() registers on every path (ADR-0116, #4131) — lets the
   * kernel name this plugin when a consumer requires one before it inits.
   */
  providesServices = ['analytics'];
  version = '1.0.0';
  type = 'standard' as const;
  dependencies: string[] = [];
  /**
   * init() probes the `data` engine ObjectQLPlugin provides for the
   * auto-bridge — order-if-present so the probe verdict is deterministic
   * (ADR-0116, #4471). Soft, not hard: without an engine the plugin
   * degrades on purpose (per-query lazy resolution / explicit
   * `executeAggregate`).
   */
  optionalDependencies: string[] = ['com.objectstack.engine.objectql'];

  private service?: AnalyticsService;
  private readonly options: AnalyticsServicePluginOptions;

  constructor(options: AnalyticsServicePluginOptions = {}) {
    this.options = options;
  }

  async init(ctx: PluginContext): Promise<void> {
    // Check if there is an existing analytics service (e.g. from dev-plugin)
    let fallbackService: IAnalyticsService | undefined;
    try {
      const existing = ctx.getService<IAnalyticsService>('analytics');
      if (existing && typeof existing.query === 'function') {
        fallbackService = existing;
        ctx.logger.debug('[Analytics] Found existing analytics service, using as fallback');
      }
    } catch {
      // No existing service — that's fine
    }

    // Auto-bridge: when caller did not supply executeAggregate, look up the
    // kernel's IDataEngine (registered as 'data' by ObjectQLPlugin) lazily and
    // translate AnalyticsStrategy's `{method, filter}` shape into the engine's
    // `{function, where}` shape. This lets users write
    //   `new AnalyticsServicePlugin({ cubes })`
    // without re-implementing the bridge in every app.
    let executeAggregate = this.options.executeAggregate;
    let executeRelationGroupAggregate: AnalyticsServiceConfig['executeRelationGroupAggregate'];
    let executeOrderCutAggregate: AnalyticsServiceConfig['executeOrderCutAggregate'];
    let autoBridged = false;
    // [#19995, ruling C] The engine's judge-only `where` admission, filled below
    // ONLY when this plugin bridges `executeAggregate` itself, and then to the
    // same engine. The judge must be the executor, or it would refuse scopes the
    // executor serves; a host that supplied its own `executeAggregate` has not
    // said which engine that is, so it is not guessed.
    let judgeFilter: AnalyticsServiceConfig['judgeFilter'];
    // The same engine's record read, for a title no aggregate can group by (see
    // `fetchRecordLabels`). Bridged on the judge's terms: a host that supplied
    // its own `executeAggregate` has not said which engine holds its records.
    let recordReader: (() => DataEngineLike['find']) | undefined;
    if (!executeAggregate) {
      const tryGetDataEngine = (): DataEngineLike | undefined => {
        try {
          const svc = ctx.getService<DataEngineLike>('data');
          return svc && typeof svc.aggregate === 'function' ? svc : undefined;
        } catch {
          return undefined;
        }
      };
      // Probe now (warn if missing) but resolve at call time so plugin order
      // does not matter as long as 'data' exists by the time a query runs.
      if (!tryGetDataEngine()) {
        ctx.logger.warn(
          '[Analytics] No "data" service registered yet at init; ' +
          'will retry per-query. Register ObjectQLPlugin or pass executeAggregate.',
        );
      }
      // The engine's own query for one bridged call — the shape both the
      // aggregate below and its relation group twin hand the engine.
      const engineAggregateQuery = ({ groupBy, aggregations, filter, timezone, context }: BridgedAggregateInput) => ({
          where: filter,
          groupBy,
          // [#10413 phase 2 / #10576] `a.filter` is the per-aggregation
          // predicate `ObjectQLStrategy` lowers a measure's own scoped
          // `filter` into. This map already renames `method` → `function`
          // for the engine's own vocabulary; dropping `filter` here — as this
          // bridge did before this line existed — would have made the
          // strategy's lowering a NO-OP on every real deployment that boots
          // through this auto-bridge (the default path: `new
          // AnalyticsServicePlugin({ cubes })` with no custom
          // `executeAggregate`), passing every unit test that stubs
          // `executeAggregate` directly while silently dropping the filter in
          // production — the exact declared-≠-enforced shape Prime Directive
          // #10 calls out. Omitted (not `filter: undefined`) when the
          // aggregation carries none, matching the engine's own
          // vacuous-filter convention.
          aggregations: aggregations?.map((a) => ({
            // [#11833] `function` is the engine contract's SIX-value
            // `AggregationFunction`. This bridge's own input declared
            // `method: string` when that history was written
            // (`StrategyContext.executeAggregate`, spec
            // `contracts/analytics-service.ts`), so the two ends of this
            // rename spoke different vocabularies: narrowing the engine side
            // to the contract turned the forward into a compile error — the
            // correct signal, and the one the deleted structural type hid by
            // declaring `function: string` on both sides.
            //
            // Since #12776 (contract) and commit aa16721b6 (this plugin's own config
            // mirror above), BOTH ends declare the enum, so the rename is
            // enum-to-enum and the parse below is defence in depth behind a
            // compile-time check rather than the only check — see
            // `parseEngineAggregateFunction` for why erased types still leave
            // it load-bearing.
            //
            // It was closed by PARSING with the spec enum itself rather than
            // by widening back to `string` (what hid it) or casting past it
            // (which keeps the hole and adds a lie). `AggregationFunction` is
            // the same schema `AggregationNodeSchema.function` is built from,
            // so there is one vocabulary, and its own error map already
            // carries the `array_agg`/`string_agg` retirement prescriptions.
            //
            // TIERING, deliberately: the producer of a non-aggregate method —
            // a cube measure whose `type` names no aggregate: a custom-SQL
            // type (`number`/`string`/`boolean`, retired from
            // `AggregationMetricType`, #21000) or one the spec never declared
            // — is already refused upstream by
            // `ObjectQLStrategy.resolveMeasureAggregation`, in the
            // undeclared-500 tier with the spec's own words
            // (`aggregateOfMeasure`). So no cube measure reaches this point
            // with one; what still could is a method the analytics layer
            // itself produced, our own drift — so this throws in the same tier
            // rather than blaming the caller, and it answers loudly instead of
            // letting the engine answer `null` per bucket under the author's
            // own measure name (the #4157 class).
            function: parseEngineAggregateFunction(a.method, a.alias),
            field: a.field,
            alias: a.alias,
            ...(a.filter ? { filter: a.filter } : {}),
          })),
          // ADR-0053 Phase 2: thread the reference tz so date buckets resolve on
          // that zone's calendar days (engine buckets in-memory when non-UTC).
          timezone,
          // ADR-0021 D-C (#3602): thread the caller's identity so the engine's
          // middleware chain scopes the read itself. `BaseEngineOptions.context`
          // is `.optional()`, so nothing ever forced this bridge to pass it —
          // and it did not, which is how an authenticated aggregate reached the
          // engine with no principal and plugin-security fell open (#3597).
          context,
        });
      const requireDataEngine = (): DataEngineLike => {
        const engine = tryGetDataEngine();
        if (!engine) {
          throw new Error(
            '[Analytics] Cannot execute aggregate: no IDataEngine ("data") service is registered. ' +
            'Add ObjectQLPlugin to the kernel or supply AnalyticsServicePlugin({ executeAggregate }).',
          );
        }
        return engine;
      };
      executeAggregate = async (objectName, input) => {
        const rows = await requireDataEngine().aggregate(objectName, engineAggregateQuery(input));
        return rows as Record<string, unknown>[];
      };
      // [relation group join] …and the same aggregate grouped also by related
      // records' attributes, which a SQL driver answers as one `LEFT JOIN …
      // GROUP BY` (objectql `relation-group-join.ts`). The request rides on a
      // symbol-keyed READ option, so no wire request can carry it; the engine
      // writes back whether it joined, and on a decline `ObjectQLStrategy`
      // serves the dimension by its FK-expand. Same engine as the executor
      // above, by construction.
      executeRelationGroupAggregate = async (objectName, input, relations) => {
        const request: { relations: typeof relations; outcome?: { kind: string; reason?: string; error?: unknown } } = { relations };
        const engine = requireDataEngine();
        const aggregate = engine.aggregate as unknown as (
          object: string, query: unknown, options: Record<symbol, unknown>,
        ) => Promise<unknown>;
        const rows = await aggregate.call(engine, objectName, engineAggregateQuery(input), {
          [RELATION_GROUP_BY]: request,
        });
        if (request.outcome?.kind === 'joined') return { joined: true, rows: rows as Record<string, unknown>[] };
        // [#33876] The read's driver compiles no semi-join: the engine's
        // refusal travels back for the strategy to throw — no FK-expand.
        if (request.outcome?.kind === 'refused' && request.outcome.error instanceof Error) {
          return { joined: false, reason: request.outcome.error.message, refusal: request.outcome.error };
        }
        return {
          joined: false,
          reason: request.outcome?.reason ?? 'the "data" engine does not serve a relation group join',
        };
      };
      // [order and cut] …and the same aggregate ordered, cut and counted by
      // the driver's own statement. Declinable: where the engine cannot serve
      // the cut it reads nothing and says so, and `ObjectQLStrategy` reads
      // every group and cuts in memory. Same engine as the executor above.
      executeOrderCutAggregate = async (objectName, input, cut) => {
        const request: {
          orderBy: typeof cut.orderBy; limit: number; declinable: true;
          outcome?: { kind?: unknown; totalGroups?: unknown };
          declined?: { reason?: unknown };
        } = { orderBy: cut.orderBy, limit: cut.limit, declinable: true };
        const engine = requireDataEngine();
        const aggregate = engine.aggregate as unknown as (
          object: string, query: unknown, options: Record<symbol, unknown>,
        ) => Promise<unknown>;
        const rows = await aggregate.call(engine, objectName, engineAggregateQuery(input), {
          [AGGREGATE_ORDER_CUT]: request,
        });
        const totalGroups = request.outcome?.totalGroups;
        if (request.outcome?.kind === 'served' && typeof totalGroups === 'number') {
          return { served: true, rows: rows as Record<string, unknown>[], totalGroups };
        }
        const reason = request.declined?.reason;
        return { served: false, reason: typeof reason === 'string' ? reason : 'the "data" engine did not order and cut the groups' };
      };
      autoBridged = true;
      recordReader = () => {
        const engine = tryGetDataEngine();
        return typeof engine?.find === 'function' ? engine.find.bind(engine) : undefined;
      };

      // [#19995, ruling C] …and the judge, resolved per call through the same
      // `tryGetDataEngine` the executor above uses, so the two are one engine by
      // construction. Called as the engine's own method: it reads the engine's
      // registry. Three answers:
      //   - the engine carries `judgeFilter` (ObjectQL does): its verdict;
      //   - no engine at all: `undefined`, silently, because the executor above
      //     refuses the query itself, loudly;
      //   - an engine without the member (a 'data' service that is not
      //     ObjectQL): `undefined`, and the host is told ONCE that read scopes
      //     reach that engine unjudged. `warn`: a functional degradation, the
      //     answers are the ones this host gave before the hook existed.
      let reportedEngineWithoutJudge = false;
      judgeFilter = (objectName, where, options) => {
        const engine = tryGetDataEngine();
        if (!engine) return undefined;
        if (typeof engine.judgeFilter === 'function') return engine.judgeFilter(objectName, where, options);
        if (!reportedEngineWithoutJudge) {
          reportedEngineWithoutJudge = true;
          ctx.logger.warn(
            `[Analytics] The "data" engine has no judgeFilter (IObjectQLEngine.judgeFilter), so row-level read ` +
            `scopes composed into its aggregates (first: "${objectName}") are not judged by the engine before they ` +
            `are composed. Scope shapes this package can judge itself are still refused with the policy withheld ` +
            `(READ_SCOPE_COMPILE_FAILED / 500); a scope the engine refuses through a door that reads the object's ` +
            `fields comes back as its 400, whose message names the policy. Register ObjectQLPlugin's engine as ` +
            `"data" to have it judged. Reported once.`,
          );
        }
        return undefined;
      };
    }

    // Auto-bridge raw SQL when the data engine exposes `execute()` and the
    // caller did not supply their own `executeRawSql`. This unlocks
    // NativeSQLStrategy (priority 10) which can emit `LEFT JOIN`s for
    // dotted dimension/measure references like `account.industry`.
    let executeRawSql = this.options.executeRawSql;
    let autoBridgedRawSql = false;
    if (!executeRawSql) {
      const tryGetExecutor = (): DataEngineLike | undefined => {
        try {
          const svc = ctx.getService<DataEngineLike>('data');
          return svc && typeof svc.execute === 'function' ? svc : undefined;
        } catch {
          return undefined;
        }
      };
      // Always wire the bridge — resolution happens at call time, mirroring
      // the executeAggregate auto-bridge above. This way plugin-init order
      // does not matter as long as `data` exists by the time a query runs.
      executeRawSql = async (objectName, sql, params) => {
        const engine = tryGetExecutor();
        if (!engine || !engine.execute) {
          throw new Error(
            '[Analytics] Cannot execute raw SQL: no IDataEngine ("data") service with execute() is registered.',
          );
        }
        // NativeSQLStrategy emits `$1, $2, …` placeholders. Knex (used by
        // driver-sql) speaks `?` placeholders, so translate.
        const knexSql = sql.replace(/\$(\d+)/g, '?');
        // #5033 — `object` is ObjectQL's FIRST driver-selection key. This bridge
        // received the object name and dropped it, so every dataset raw-SQL read
        // fell through to the DEFAULT driver while the object-routed path
        // (`executeAggregate` → `engine.aggregate(objectName, …)`, right above)
        // resolved the object's own datasource. The two dataset execution paths
        // must give ONE answer to "which datasource is this object in": an
        // object routed elsewhere (ADR-0057 §3.6 telemetry split, an explicit
        // `object.datasource`, a `datasourceMapping` rule) read `no such table`
        // on the default DB and degraded to a confident `0` over live rows.
        const result = await engine.execute(knexSql, { args: params, object: objectName });
        // A driver that cannot run SQL (e.g. the in-memory driver) returns
        // null from execute(). Silently mapping that to [] made EVERY dataset
        // query on such environments report "No rows" while looking healthy
        // (HTTP 200, compiled SQL attached). Throw a TYPED error instead so
        // the orchestrator can fall back to an aggregate-based strategy —
        // never fabricate an empty result.
        if (result === null || result === undefined) {
          const err = new Error(
            '[Analytics] The "data" engine\'s driver returned null for raw SQL — ' +
            'this driver does not support SQL execution. The query will fall back ' +
            'to an aggregate-based strategy when one is available.',
          ) as Error & { code: string };
          err.code = 'RAW_SQL_UNSUPPORTED';
          throw err;
        }
        // [#41875] The three shapes a `knex.raw` read answers (`IDataEngine.execute`
        // declares `unknown`): the row array (SQLite), `{ rows }` (PostgreSQL), and
        // mysql2's `[rows, fields]` tuple, whose first element IS the row array. A
        // row is an object, never an array, so the tuple cannot be mistaken for
        // rows; read as rows, it answered MySQL's two halves as two empty rows.
        if (Array.isArray(result)) {
          return (Array.isArray(result[0]) ? result[0] : result) as Record<string, unknown>[];
        }
        const rows = (result as { rows?: unknown }).rows;
        if (Array.isArray(rows)) return rows as Record<string, unknown>[];
        // [#48218] Any other answer is not rows. Read as `[]` it was an empty
        // report with no error; it is the same capability miss as `null` above,
        // so it takes the same typed error and the same fallback. The answer's
        // own text stays out of the message: it is the database's, unread.
        const err = new Error(
          '[Analytics] The "data" engine\'s driver answered raw SQL with something other than rows ' +
          `(${typeof result}): a row array, { rows } or [rows, fields] is read. The query will fall ` +
          'back to an aggregate-based strategy when one is available.',
        ) as Error & { code: string };
        err.code = 'RAW_SQL_UNSUPPORTED';
        throw err;
      };
      autoBridgedRawSql = true;
    }

    // Default capabilities: when we have an aggregate bridge, advertise
    // ObjectQL support so ObjectQLStrategy is selected. Callers can still
    // override via options.queryCapabilities.
    const queryCapabilities = this.options.queryCapabilities
      ?? (() => ({
        nativeSql: !!executeRawSql,
        objectqlAggregate: !!executeAggregate,
        inMemory: false,
      }));

    // ADR-0021 D-C — wire the read-scope provider. Prefer an explicit option;
    // otherwise auto-bridge to a registered `'security'` service that exposes
    // `getReadFilter(object, context)` (resolved at call time so plugin-init
    // order does not matter). This keeps analytics decoupled from security.
    interface SecurityReadFilter {
      getReadFilter(
        object: string,
        context?: ExecutionContext,
      ):
        | FilterCondition
        | null
        | undefined
        | Promise<FilterCondition | null | undefined>;
    }
    /**
     * The three resolutions of the `security` service, for the ROW-LEVEL half
     * of the read — the same three the OBJECT-LEVEL bridge below tells apart,
     * and for the same reason.
     *
     *   ABSENT   — the context answers `getService('security')` with
     *              nothing. Only a context that answers a miss that way
     *              reaches this branch: the package's test doubles do, and no
     *              in-repo kernel does (see UNUSABLE). Kept as it was: no
     *              scope, the query runs.
     *   UNUSABLE — resolving it THREW, or the object it returned carries no
     *              `getReadFilter`. A throw is UNUSABLE whatever caused it: a
     *              wired-but-broken provider, or — on the in-repo kernels,
     *              `ObjectKernel` and `LiteKernel` — a `security` service
     *              nothing ever registered, because their synchronous
     *              `getService` throws on a miss. Either way the answer here
     *              is NOT "no row restriction" — that value means one thing
     *              only (`ISecurityService.getReadFilter`: "this caller has no
     *              row restriction on this object"), and spending it on a
     *              provider that never answered is how a query ends up running
     *              with no row-level policy at all. It REFUSES, and says why.
     *   USABLE   — ask it.
     *
     * [#22235] So a deployment that registers no security service is REFUSED
     * here, fail-closed, by declaration — not by an accident of how the lookup
     * fails. Its object-level sibling below refuses the same query first.
     *
     * ⛔ The refusal is a THROW, not a louder log over an `undefined`: a log is
     * not a refusal. `AnalyticsService.resolveReadScopes` is the fail-closed
     * seam that already denies the whole query when this provider throws (it
     * has since ADR-0021 D-C), so serving nothing is the same outcome the
     * object-level bridge produces.
     *
     * [commit 54b3d1d4a] It needs no NEW error code — and the clause that used to follow,
     * "and no new envelope here", was the finding. An envelope is not a second
     * outcome, it is what stops the outcome being decided by wording:
     * `queryDataset`'s catch re-throws whatever declares `code` + `status` and
     * sends everything else to a six-substring sniff over driver phrasing,
     * three limbs of which (`not registered`, `unknown object`,
     * `is not a registered object`) are what a security refusal says. This
     * refusal propagated only because its text happened to miss all six.
     * {@link readScopeUnresolvedError} carries the code the sibling lowering
     * stage already owns, so the coincidence is gone without a ledger row.
     */
    type SecurityReadFilterResolution =
      | { kind: 'usable'; svc: SecurityReadFilter }
      | { kind: 'absent' }
      | { kind: 'unusable'; why: string };
    let getReadScope = this.options.getReadScope;
    let autoBridgedReadScope = false;
    let securityPresentAtInit = false;
    if (!getReadScope) {
      const trySecurity = (): SecurityReadFilterResolution => {
        let svc: SecurityReadFilter | undefined;
        try {
          svc = ctx.getService<SecurityReadFilter>('security');
        } catch (e) {
          // ⛔ Not `absent`. A throw is UNUSABLE whatever caused it: a
          // registered service that failed, or — on the in-repo kernels — a
          // name nothing ever registered, which their synchronous
          // `getService` answers by throwing. A failed security lookup is a
          // refusal everywhere else in this stack, including the object-level
          // bridge below, which used to be spelled exactly like this one and
          // now refuses (`503 SERVICE_UNAVAILABLE`).
          return {
            kind: 'unusable',
            why:
              `resolving the "security" service threw ` +
              `(${String((e as Error)?.message ?? e)})`,
          };
        }
        if (!svc) return { kind: 'absent' };
        if (typeof svc.getReadFilter !== 'function') {
          // `getReadFilter` is a REQUIRED member of `ISecurityService`, so a
          // conforming provider never lands here — reaching it means the
          // registered object is not the contract it claims to be, and a
          // provider that cannot answer "which rows" must not be read as
          // "every row".
          return {
            kind: 'unusable',
            why:
              'the registered "security" service exposes no getReadFilter(), ' +
              'so it cannot answer a row-level read scope',
          };
        }
        return { kind: 'usable', svc };
      };
      // ALWAYS wire the bridge — resolution happens at call time, mirroring the
      // executeAggregate / executeRawSql auto-bridges above. Gating the
      // ASSIGNMENT on an init-time probe (as this did) made analytics RLS
      // silently plugin-ORDER-DEPENDENT: a kernel that registers this plugin
      // before the security plugin got NO read-scope provider at all, so every
      // strategy ran unscoped and only a WARN marked it. The repo's own
      // `bootStack` harness registers in exactly that order, which is why no
      // dogfood test could ever observe analytics RLS.
      securityPresentAtInit = trySecurity().kind === 'usable';
      getReadScope = (object, context) => {
        const resolved = trySecurity();
        // The context answered the lookup with nothing (ABSENT, above) → no
        // row-scope provider. Unchanged. No in-repo kernel answers that way.
        if (resolved.kind === 'absent') return undefined;
        if (resolved.kind === 'unusable') {
          ctx.logger.error(
            `[Analytics] row-level read scope could not be resolved for "${object}" — ` +
            `refusing the query (fail-closed): ${resolved.why}. ` +
            'Analytics does not fall open and serve rows with no row-level policy applied ' +
            'when the "security" service is missing or cannot be used.',
          );
          // [commit 54b3d1d4a] Declared, not bare. `resolveReadScopes` replaces this
          // error with its own on the dataset path, but this provider is read
          // by four consumers and a bare refusal is the one kind
          // `queryDataset`'s catch classifies by WORDING — three of the six
          // substrings it matches on (`not registered`, `unknown object`,
          // `is not a registered object`) are exactly what a security refusal
          // reaches for. ⛔ The message is unchanged: the fix is the
          // declaration, never a luckier string.
          throw readScopeUnresolvedError(
            `[Analytics] row-level read scope could not be resolved for "${object}"; ` +
            'query refused (fail-closed).',
          );
        }
        return resolved.svc.getReadFilter(object, context);
      };
      autoBridgedReadScope = true;
    }

    // The OBJECT-LEVEL half of the same read, bridged the same way and for the
    // same reason the scope is: analytics stays decoupled from security, and
    // resolution happens at CALL time so plugin-registration order does not
    // decide whether the gate exists.
    //
    // ## Why there are two spellings and neither of them is "admit"
    //
    // `canReadObject` is the direct answer and the one this repo's
    // `plugin-security` serves. A security service that predates it is still a
    // conforming `ISecurityService`, and the fallback for such a service is NOT
    // to admit — falling open on absence is exactly the defect this gate
    // closes. It is `explain`, which is NOT optional on that contract and whose
    // `allowed` is the same bottom line ("would the middleware allow this
    // operation?") computed by the same enforcement walk. `explain` is the
    // heavier call, which is why it is the fallback and not the primary; it
    // never fires against an in-repo stack.
    //
    // ## The three resolutions, and why only ONE of them admits
    //
    // "The lookup answered nothing" and "the security service could not be
    // used" are different states and they get opposite answers. Collapsing
    // them is the shape of the defect this whole change removes, one level up.
    //
    //   ABSENT   — the context answers `getService('security')` with nothing.
    //              Only a context that answers a miss that way reaches this
    //              branch: the package's test doubles do, and no in-repo
    //              kernel does (see UNUSABLE). It ADMITS, and the first query
    //              that finds it reports it once (below) — not at init, where
    //              the service is usually just not registered YET.
    //   UNUSABLE — resolving it THREW, or the object it returned carries
    //              neither `canReadObject` nor `explain`. A throw is UNUSABLE
    //              whatever caused it: a wired-but-broken provider, or — on
    //              the in-repo kernels, `ObjectKernel` and `LiteKernel` — a
    //              `security` service nothing ever registered, because their
    //              synchronous `getService` throws on a miss. For a
    //              wired-but-broken provider `/data`'s middleware does NOT fall
    //              open either, so admitting here would reopen the exact
    //              divergence between the two doors that this gate closes, and
    //              silently. It REFUSES, fail-closed, and says why at `error`,
    //              naming the object. It reached no verdict, so it THROWS and
    //              the gate answers `503 SERVICE_UNAVAILABLE`, not the 403 of
    //              a denial (#25561).
    //   USABLE   — ask it (below).
    //
    // [#22235] The declaration (the maintainer's ruling): a deployment that
    // registers no security service is REFUSED at this door, fail-closed — the
    // in-repo kernels throw on the miss, so it lands in UNUSABLE. [#25561] The
    // refusal answers `503 SERVICE_UNAVAILABLE` (the service is "not loaded"),
    // the same as a registered service that is broken: the code moved from
    // 403, the fail-closed refusal did not. `/data` carries no object-level
    // gate on such a deployment, so the two doors do NOT agree there: a loud
    // refusal is preferred over a silent admit. A
    // composition that wants analytics to answer registers a security service,
    // or its host supplies its own `admitObjectRead`.
    // `admission-bridge-resolution.test.ts` pins it on both in-repo kernels.
    //
    // The distinction is worth the type: both unusable corners used to be
    // spelled `return undefined` beside the absent one, and three lines later
    // all three read `if (!svc) return true`. A lookup that throws is never
    // read as a lookup that answered nothing.
    interface SecurityReadAdmission {
      canReadObject?(object: string, context?: ExecutionContext): boolean | Promise<boolean>;
      explain?(
        request: { object: string; operation: string },
        callerContext?: ExecutionContext,
      ): Promise<{ allowed?: boolean }>;
    }
    type SecurityAdmissionResolution =
      | { kind: 'usable'; svc: SecurityReadAdmission }
      | { kind: 'absent' }
      | { kind: 'unusable'; why: string };
    let admitObjectRead = this.options.admitObjectRead;
    let autoBridgedReadAdmission = false;
    if (!admitObjectRead) {
      const trySecurityAdmission = (): SecurityAdmissionResolution => {
        let svc: SecurityReadAdmission | undefined;
        try {
          svc = ctx.getService<SecurityReadAdmission>('security');
        } catch (e) {
          // ⛔ Not `absent`. A throw is UNUSABLE whatever caused it: a
          // registered service that failed, or — on the in-repo kernels — a
          // name nothing ever registered, which their synchronous
          // `getService` answers by throwing. A failed security lookup is a
          // refusal everywhere else in this stack.
          return {
            kind: 'unusable',
            why:
              `resolving the "security" service threw ` +
              `(${String((e as Error)?.message ?? e)})`,
          };
        }
        if (!svc) return { kind: 'absent' };
        if (typeof svc.canReadObject !== 'function' && typeof svc.explain !== 'function') {
          // A registered service that answers neither question cannot admit
          // anything. `explain` is NON-optional on `ISecurityService`, so a
          // conforming provider never lands here — reaching it means the
          // registered object is not the contract it claims to be.
          return {
            kind: 'unusable',
            why:
              'the registered "security" service exposes neither canReadObject() ' +
              'nor explain(), so it cannot answer an object-level read admission',
          };
        }
        return { kind: 'usable', svc };
      };
      // [#22154] Absence is judged where it is used, not where init starts
      // (AGENTS.md "Startup registry reads"). At this plugin's init the
      // "security" service is not registered yet on any composition that
      // ships plugin-security: that plugin registers it in its own start(),
      // after every init(). This bridge resolves per call, so plugin order is
      // not significant. A WARN at init asserted a verdict the same boot
      // contradicts; init reports the absence at `info` (below), and the
      // report waits for a query that needs the gate and finds no service. On
      // the in-repo kernels that query's lookup THROWS, so it is the UNUSABLE
      // branch's `error` and a refusal, on every query; only a context that
      // answers the miss with nothing reaches the ABSENT branch's WARN.
      //
      // That WARN is once per bridge, i.e. per plugin init: the state is the
      // context's, every later query is admitted the same way, and repeating it
      // per query buries it. Deliberately NOT a module binding — a second
      // kernel in the same process (a test run, a `verify` harness) must get
      // its own report.
      // The flag records only that the report was made; it caches no verdict:
      // every query still resolves the service afresh.
      let admissionAbsenceReported = false;
      admitObjectRead = async (object, context) => {
        const resolved = trySecurityAdmission();
        // The context answered the lookup with nothing (ABSENT, above): ADMIT,
        // exactly as before, and say so once. No in-repo kernel reaches this
        // line — they throw on a miss, which is UNUSABLE below.
        if (resolved.kind === 'absent') {
          if (!admissionAbsenceReported) {
            admissionAbsenceReported = true;
            ctx.logger.warn(
              '[Analytics] No admitObjectRead configured and no "security" service registered when an ' +
              `analytics query needed one (first: "${object}") — analytics queries do NOT enforce the ` +
              'OBJECT-LEVEL read grant. On a SQL driver that means any authenticated caller can post an ' +
              'inline dataset and read counts and groupings for an object they hold no grant on. Supply ' +
              'admitObjectRead or register a security service. Reported once; later queries are ' +
              'admitted the same way.',
            );
          }
          return true;
        }
        if (resolved.kind === 'unusable') {
          ctx.logger.error(
            `[Analytics] object-level read admission could not be resolved for "${object}" — ` +
            `denying the query (fail-closed): ${resolved.why}. ` +
            'The "security" service is missing or cannot be used, so no verdict was reached; ' +
            'analytics refuses rather than fall open.',
          );
          // [#25561] A refusal that reached no verdict does not answer as
          // one: THROW, so the gate answers `503 SERVICE_UNAVAILABLE`, never
          // the `403 PERMISSION_DENIED` a real denial gets. Declared, not bare,
          // for the reason the row-scope bridge above gives.
          throw readAdmissionUnresolvedError(object);
        }
        const svc = resolved.svc;
        if (typeof svc.canReadObject === 'function') {
          return await svc.canReadObject(object, context);
        }
        const decision = await svc.explain!({ object, operation: 'read' }, context);
        // A conforming `explain` always answers `allowed`; a shape that does
        // not is a broken provider, and the fail-closed reading is the only
        // safe one here.
        return decision?.allowed === true;
      };
      autoBridgedReadAdmission = true;
    }
    // The host's narrowing composes over whichever provider was wired above,
    // so a host scoping reads per actor keeps the security verdict underneath
    // its own instead of replacing it (`narrowObjectReadAdmission`).
    if (this.options.narrowObjectReadAdmission) {
      admitObjectRead = composeNarrowedReadAdmission(admitObjectRead, this.options.narrowObjectReadAdmission);
    }

    // [#20917] The FIELD-LEVEL half of the same read
    // (`AnalyticsServiceConfig.getReadableFields`), bridged the same way and
    // for the same reasons as the two halves above: resolution at CALL time,
    // and the three resolutions kept apart. There is no plugin option for it:
    // the reader is the security service's, and a host that composes its own
    // reader constructs `AnalyticsService` with it.
    //
    //   ABSENT   — the context answers the lookup with nothing; only a context
    //              that answers a miss that way reaches this (no in-repo
    //              kernel does). The provider answers `undefined` ("no
    //              answer"), which judges no field.
    //   UNUSABLE — resolving it threw — on the in-repo kernels that includes
    //              a `security` service nothing ever registered, since they
    //              throw on a miss — or it carries no `getReadableFields` (a
    //              REQUIRED member of `ISecurityService`, so a conforming
    //              provider never lands here). The provider THROWS, and the
    //              service refuses the query fail-closed: a reader that never
    //              answered must not be read as "every field readable".
    //   USABLE   — ask it.
    interface SecurityReadableFields {
      getReadableFields?(object: string, context?: ExecutionContext): Promise<string[] | undefined>;
    }
    const getReadableFields: AnalyticsServiceConfig['getReadableFields'] = async (object, context) => {
      let svc: SecurityReadableFields | undefined;
      try {
        svc = ctx.getService<SecurityReadableFields>('security');
      } catch (e) {
        throw new Error(
          `resolving the "security" service threw (${String((e as Error)?.message ?? e)})`,
        );
      }
      if (!svc) return undefined;
      if (typeof svc.getReadableFields !== 'function') {
        throw new Error(
          'the registered "security" service exposes no getReadableFields(), so it cannot answer ' +
          'which fields the caller may read',
        );
      }
      return svc.getReadableFields(object, context);
    };

    // [#20935] The QUERY-side half (`AnalyticsServiceConfig.getQueryableFields`):
    // which fields the caller may filter, sort, group or aggregate by. A field
    // the caller is served MASKED is in the read projection above and is NOT
    // queryable — the engine's two query guards refuse it — so the gate asks
    // both. Bridged the same way, with the same three resolutions:
    //
    //   ABSENT   — the lookup answered nothing: `undefined`, no answer, as
    //              above.
    //   UNUSABLE — resolving it threw (a never-registered service included,
    //              on the in-repo kernels): THROW, the query is refused.
    //   USABLE   — ask its `getQueryableFields`.
    //
    // ⛔ And one more state the read half does not have: a USABLE service that
    // cannot give THIS answer — it predates the method, or it answered
    // `undefined`. The fallback is NOT the read projection alone, which counts a
    // masked field readable and would admit exactly the queries this half
    // exists to refuse. It fails CLOSED: the read projection less every field
    // whose declaration carries a `maskingRule`, whoever the caller is. That
    // over-refuses a caller the rule is lifted for — a system one included —
    // which is the safe direction and the only one available: an older reader
    // cannot say for whom a rule is lifted, and deciding that here (reading the
    // caller's capabilities, or its system bit) would be a second copy of the
    // masking rule.
    interface SecurityQueryableFields extends SecurityReadableFields {
      getQueryableFields?(object: string, context?: ExecutionContext): Promise<string[] | undefined>;
    }
    const maskingRuleFields = (object: string): Set<string> => {
      const fields = dataEngine()?.getObject?.(object)?.fields as unknown;
      const out = new Set<string>();
      const collect = (name: unknown, def: unknown) => {
        const rule = (def as { maskingRule?: unknown } | null | undefined)?.maskingRule;
        if (typeof name === 'string' && name && rule !== undefined && rule !== null) out.add(name);
      };
      if (Array.isArray(fields)) {
        for (const f of fields) collect((f as { name?: unknown } | null)?.name, f);
      } else if (fields && typeof fields === 'object') {
        for (const [name, def] of Object.entries(fields as Record<string, unknown>)) collect(name, def);
      }
      return out;
    };
    const getQueryableFields: AnalyticsServiceConfig['getQueryableFields'] = async (object, context) => {
      let svc: SecurityQueryableFields | undefined;
      try {
        svc = ctx.getService<SecurityQueryableFields>('security');
      } catch (e) {
        throw new Error(
          `resolving the "security" service threw (${String((e as Error)?.message ?? e)})`,
        );
      }
      if (!svc) return undefined;
      if (typeof svc.getQueryableFields === 'function') {
        const answer = await svc.getQueryableFields(object, context);
        if (answer !== undefined) return answer;
      }
      if (typeof svc.getReadableFields !== 'function') {
        throw new Error(
          'the registered "security" service exposes neither getQueryableFields() nor getReadableFields(), ' +
          'so it cannot answer which fields the caller may query on',
        );
      }
      const readable = await svc.getReadableFields(object, context);
      if (readable === undefined) return undefined;
      const masked = maskingRuleFields(object);
      return readable.filter((f) => !masked.has(f));
    };

    // ADR-0021 — relationship → target-object resolver. A dataset's `include`
    // names relationship FIELDS on the base object, of any type that holds one
    // record's id (lookup, master_detail, user, tree: [#46553]); the joined
    // TABLE is the object the field points at (which can differ from the field
    // name, e.g. lookup `account` → object `crm_account`). Resolve from the 'data'
    // engine's object schema at compile time so cross-object joins target the
    // right table. Resolved lazily so plugin-init order doesn't matter.
    const relationshipResolver = (baseObject: string, relationshipName: string): string | undefined => {
      const engine = (() => {
        try {
          const svc = ctx.getService<DataEngineLike>('data');
          return svc && typeof svc.getObject === 'function' ? svc : undefined;
        } catch { return undefined; }
      })();
      const obj = engine?.getObject?.(baseObject);
      const field = obj?.fields?.[relationshipName];
      if (field) {
        // The ONE arbiter says which types point at an object and at which one:
        // the linter that admits an `include` asks it too, a `user` field may
        // leave `reference` out, and an object- or array-valued `reference` is
        // never returned as the JOINED TABLE. Absence is the contract's answer,
        // and absence here falls through to the rejection below.
        //
        // The throw is caught at the site because this resolver runs inside
        // dataset compilation: the compiler's own "cannot resolve this
        // relationship" refusal is the diagnostic the caller understands, and a
        // TypeError escaping into it would replace that refusal with a crash.
        let reference: string | undefined;
        try {
          reference = referenceTargetOf(field);
        } catch (err: any) {
          ctx.logger.warn(
            `[Analytics] relationship "${baseObject}.${relationshipName}" names no readable target object, `
            + `so any dataset including it is rejected rather than joined against an unreadable table: `
            + `${err?.message ?? err}`,
          );
          reference = undefined;
        }
        if (reference) return reference;
      }
      // Unknown to the schema — fall back to the relationship name as the table
      // (legacy same-name convention). Returning undefined would make the
      // compiler reject the dataset; the name-as-table fallback is safer for
      // engines that don't expose getObject.
      return engine ? undefined : relationshipName;
    };

    // ADR-0021 — dimension display-label resolution. `queryDataset` groups by a
    // dimension's raw stored value; for `select` fields the user-facing text is
    // the option label, and for `lookup`/`master_detail` fields it's the related
    // record's display name. Wire the two low-level capabilities the resolver
    // needs from the 'data' engine (resolved lazily so plugin-init order is free):
    //   - field metadata (select options + lookup target), via getObject
    //   - id→name pairs, via the executeAggregate bridge (group by id + name),
    //     or via the engine's record read where the name is a formula
    const dataEngine = (): DataEngineLike | undefined => {
      try {
        const svc = ctx.getService<DataEngineLike>('data');
        return svc && typeof svc.getObject === 'function' ? svc : undefined;
      } catch { return undefined; }
    };

    // #16773 — a select option's `label` (`SelectOptionSchema.label`) is a
    // PLAIN authored string; its translation, if any, lives in an i18n
    // TRANSLATION BUNDLE, not on the field metadata `getObjectFields` reads.
    // Resolved lazily, same as `dataEngine` above, so plugin-init order is
    // free and a kernel with no i18n service configured degrades to exactly
    // today's (locale-blind, authored-label) behaviour.
    const i18nService = (): II18nService | undefined => {
      try {
        const svc = ctx.getService<II18nService>('i18n');
        return svc && typeof svc.getTranslations === 'function' && typeof svc.getLocales === 'function'
          ? svc
          : undefined;
      } catch { return undefined; }
    };
    // What one object's option labels are translated with: the table and the
    // options of the metadata route (`readerTranslation`, `@objectstack/types`),
    // the reader's platform language included where the object's package
    // declares no `i18n` (#47374). The console relabels a grouped row by the
    // label that read serves, so the two have to answer in one language.
    //
    // [#35707] A service whose `getLocales` or `getTranslations` throws is a
    // translation fault, answered as the metadata route answers it: no table,
    // so the option labels stay authored, and one `warn` line saying why (a
    // functional degradation — the labels are served, untranslated). The
    // dataset tools tell their caller through the same service's catalogue
    // read (`translationWarning`).
    const readerTranslationOf = (i18n: II18nService, locale: string): ReaderTranslation | undefined => {
      try {
        return readerTranslation(i18n, locale);
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        ctx.logger.warn(
          `[Analytics] The translations could not be read (${reason}), so dimension option labels are served untranslated.`,
        );
        return undefined;
      }
    };
    // The read scope of a label lookup, judged before it is `$and`-ed into the
    // read. Every label hook that reads records runs it: a related record's
    // name (`fetchRecordLabels`) and an organization's units.
    const assertLabelScopeRunnable = (
      scope: Record<string, unknown> | undefined,
      targetObject: string,
      context: ExecutionContext | undefined,
    ): void => {
      // [#14329] The FOURTH read-scope door, and the same guard the other
      // three answer with. #13640 guarded the ObjectQL engine merge and
      // #13926 the echo merge and `NativeSQLStrategy.applyReadScope`; this
      // hook is a fourth consumer of the same `readScopeProvider` output
      // that meets NEITHER `compileScopedFilterToSql` nor the guard — the
      // `$and` below hands the scope straight to `executeAggregate`, so a
      // vacating spelling (`$not` over `$in: []` and its measured siblings,
      // reachable from any out-of-repo `getReadScope` producer the
      // `StrategyContext` spec contract admits) used to let this per-record
      // read run effectively unscoped for the ids in hand — leaking exactly
      // the display names the referenced object's RLS exists to hide.
      //
      // Placement mirrors `ObjectQLStrategy.resolveFkAttr`, this hook's
      // structural twin (same id-`$in` `$and` scope, same `executeAggregate`,
      // guarded since #13640): AFTER the early returns, because a call that
      // reads nothing cannot widen anything and refusing it would be pure
      // over-denial; and BEFORE the chunk loop, so one scope gets one verdict
      // rather than one per 500 ids. The condition is spelled to match the
      // composition on the next line exactly, so the set of scopes guarded
      // and the set of scopes `$and`-ed are provably the same set.
      //
      // ⛔ Zero compiler change: the #13571 lowering residue is ruled and
      // untouched. This guard is the walk, not the lowering.
      if (scope) assertReadScopeCannotVacate(scope, targetObject);
      // [#19995] …and the rest of `resolveFkAttr`'s door, which #14329's
      // placement argument extends to: the comparand faces, the placeholder
      // resolver, and (ruling C) the engine's own admission, all on the scope
      // alone, before the `$and` below. Without them the scope reached the
      // engine unjudged here, and a scope the engine refuses came back as its
      // 400 with the policy's field and comparand in the message. Measured on
      // the dataset door, whose sort-key label pass (an `order` on a lookup
      // dimension) propagates that refusal to the caller. The display pass
      // catches it and renders raw ids, so there the refusal only reaches the
      // log. Same envelope as the other engine-bound merges, withheld on the
      // wire; the display pass's catch is untouched.
      // [ADR-0139 D6] The engine's `ReadableIds` leaf admitted, as at the
      // two merges this door mirrors: the `$and` below hands the scope to
      // `executeAggregate` — the engine — whose boundary composes it.
      // [ADR-0155 D4] …and the fixed-read leaf brands, as at those merges.
      if (scope) {
        assertReadScopeComparandsRunnable(scope, targetObject, {
          admitReadableIds: true,
          admitFixedReadLeaves: READ_SCOPE_FIXED_READ_LEAF_BRANDS,
          fixedReadLeafRefusal: fixedReadLeafRefusalSinkOf(ctx.logger),
          object: targetObject,
        });
      }
      if (scope) assertReadScopePlaceholdersResolvable(scope, targetObject, context);
      if (scope) assertReadScopeAdmittedByEngine(scope, targetObject, context, { judgeFilter });
    };
    const labelResolver: DimensionLabelDeps = {
      getObjectFields: (objectName) => dataEngine()?.getObject?.(objectName)?.fields,
      fetchRecordLabels: async (targetObject, ids, scope, context) => {
        const map = new Map<unknown, string>();
        // The record's title field (ADR-0079) — see `pickDisplayField`. A
        // `formula` title has no column to group by, so it is read off the
        // records instead; with no record read to ask, the title is picked
        // among the stored fields.
        const target = dataEngine()?.getObject?.(targetObject);
        const findRecords = recordReader?.();
        const fields = findRecords || !target?.fields
          ? target?.fields
          : Object.fromEntries(Object.entries(target.fields).filter(([, field]) => !isVirtualSearchField(field)));
        const displayField = pickDisplayField(fields, target?.nameField);
        // [#48227] Without a title nothing can be named. Under a scope the ids are
        // still read, so a record the caller can read is told from one they cannot.
        if ((!displayField && !scope) || !executeAggregate || ids.length === 0) return map;
        assertLabelScopeRunnable(scope, targetObject, context);
        // #3680 — the sort-key pass hands over the PRE-window id set (every
        // grouped value, not just the displayed page), so a high-cardinality
        // lookup dimension can push thousands of ids through here. Chunk the
        // `$in` so the bound-parameter count stays under every driver's limit
        // (SQLite's historic floor is 999 variables).
        const CHUNK = 500;
        for (let i = 0; i < ids.length; i += CHUNK) {
          // #3602 — AND the referenced object's own read scope into the id filter,
          // with `$and` (never key-merge) so it cannot be displaced by the id
          // predicate — the same composition the strategy uses for the aggregate.
          // Without it this per-record read leaks display names the target's RLS
          // would hide (fires when the referenced object is stricter than the base).
          const idFilter: Record<string, unknown> = { id: { $in: ids.slice(i, i + CHUNK) } };
          const filter = scope ? { $and: [idFilter, scope] } : idFilter;
          // #3602 second belt, on both reads — `scope` above is the analytics
          // layer's own predicate on this per-record read; the context makes the
          // engine's middleware scope it as well.
          //
          // A formula title is evaluated by the engine's record read, one read
          // for the whole chunk, under the caller's own field permissions: a
          // title the caller may not read on the record (or one computed from a
          // field they may not) comes back absent, and the id stays.
          //
          // A stored title is grouped by (id, displayField) — one row per record.
          // A count keeps engines that require ≥1 aggregation happy; the count
          // itself is unused.
          const rows: Record<string, unknown>[] = displayField && findRecords && isVirtualSearchField(fields?.[displayField])
            ? await findRecords(targetObject, { where: filter as FilterCondition, fields: ['id', displayField], context })
            : await executeAggregate(targetObject, {
                groupBy: displayField ? ['id', displayField] : ['id'],
                aggregations: [{ field: 'id', method: 'count', alias: '_c' }],
                filter,
                context,
              });
          for (const r of rows) {
            const title = displayField ? r[displayField] : undefined;
            if (r.id == null) continue;
            if (title != null && String(title).trim() !== '') map.set(r.id, String(title));
            // A blank title names nothing, so the id stays, said under a scope.
            else if (scope) map.set(r.id, String(r.id));
          }
        }
        return keyedAsGiven(ids, map);
      },
      // #16773 — route a select option label through the SAME translator the
      // object-metadata REST endpoint uses (`GET /meta/object/:name`, which
      // is where the console's list/kanban/grid renderers get theirs), so a
      // chart's category/series labels match what those surfaces render for
      // the identical field. `undefined` (no i18n service, no locales
      // declared, or nothing in the bundle for this locale) leaves the
      // caller's authored-label fallback untouched.
      translateSelectOptions: (objectName, fieldName, options, locale) => {
        if (!locale) return undefined;
        const i18n = i18nService();
        if (!i18n) return undefined;
        const engine = dataEngine();
        const served = engine?.getObject?.(objectName);
        const translation = readerTranslationOf(i18n, locale)?.forObject(engine?.registry, objectName, served);
        if (!translation?.bundle) return undefined;
        // `value` here is `unknown` (an option's stored value, of whatever
        // shape the field declares); `ObjectFieldLike.options[].value` narrows
        // to `string | number | boolean` (`SelectOptionSchema.value`'s real
        // runtime type). The cast is a type-only widening back to what this
        // capability's own signature promises — no value is coerced.
        //
        // [#22178] A picklist-bound field (`FieldSchema.picklist`) is served
        // with its list's options resolved onto it AND `picklist` kept
        // (`PicklistServedFieldSchema`), and its option labels translate
        // under `picklists.<name>.options.<value>`, which every referencing
        // field inherits. `translateObject` takes that branch only for a
        // field that carries `picklist`, so a synthetic field holding
        // `options` alone served the authored labels in every locale while
        // `GET /meta/object/:name` relabelled the same field. `picklist` is
        // read from the same served field the caller's `options` came from
        // (`getObjectFields` above reads `getObject(objectName).fields`). A
        // field with inline `options` carries no `picklist`, so its
        // synthetic field is exactly what it was before.
        const picklist = served?.fields?.[fieldName]?.picklist;
        const fields: Record<string, ObjectFieldLike> = {
          [fieldName]: {
            name: fieldName,
            options: options as ObjectFieldLike['options'],
            ...(typeof picklist === 'string' && picklist.length > 0 ? { picklist } : {}),
          },
        };
        const doc: ObjectLike = { name: objectName, fields };
        // [#45687] With the object's packaged base: an option the customer
        // renamed renders as they wrote it.
        const translated = translateObject(doc, translation.bundle, translation.options);
        const translatedField = Array.isArray(translated.fields)
          ? translated.fields.find((f) => f && f.name === fieldName)
          : translated.fields?.[fieldName];
        return Array.isArray(translatedField?.options)
          ? (translatedField.options as typeof options)
          : undefined;
      },
      // ADR-0158 L2 — the platform's per-locale unit names are served by the
      // i18n service as `messages.standardUnit<CODE>`
      // (`@objectstack/platform-objects`, `standard-unit-names.ts`). `t()`
      // echoes the key back on a miss.
      translateStandardUnit: (code, locale) => {
        const i18n = i18nService();
        if (!locale || typeof i18n?.t !== 'function') return undefined;
        const key = `messages.standardUnit${code}`;
        try {
          const name = i18n.t(key, locale);
          return typeof name === 'string' && name !== '' && name !== key ? name : undefined;
        } catch { return undefined; }
      },
      fetchOrganizationUnitLabels: async (scope, context) => {
        // An install without the object registered has no organization units.
        if (!executeAggregate || !dataEngine()?.getObject?.(ORGANIZATION_UNIT_OBJECT)) return new Map();
        try {
          assertLabelScopeRunnable(scope, ORGANIZATION_UNIT_OBJECT, context);
          return organizationUnitLabelsOf(await executeAggregate(ORGANIZATION_UNIT_OBJECT, {
            groupBy: ORGANIZATION_UNIT_GROUPS,
            aggregations: [{ field: 'id', method: 'count', alias: '_c' }],
            ...(scope ? { filter: scope } : {}),
            context,
          }));
        } catch (error) {
          // A caller who may not read the units (an external member) is the
          // ordinary case: the bare codes render. Any other failure renders
          // them too, and is reported.
          if ((error as { status?: unknown } | null)?.status !== 403) {
            ctx.logger.warn(
              `[Analytics] The organization's units of measure could not be read (${error instanceof Error ? error.message : String(error)}), `
              + 'so their codes are shown without a label.',
            );
          }
          return new Map();
        }
      },
      // [#47764] The values a filter compares a reference field with, over the same guarded read.
      readReferenceValues: executeAggregate
        ? createReferenceValueReader({
            objectOf: (name) => dataEngine()?.getObject?.(name),
            assertScopeRunnable: assertLabelScopeRunnable,
            aggregate: executeAggregate,
            logger: ctx.logger,
          })
        : undefined,
      // [#48227] The names `referenceNameVisible` serves, from the engine's own `$expand`.
      fetchDeclaredReferenceNames: recordReader
        ? createDeclaredReferenceNameReader({
            fieldsOf: (name) => dataEngine()?.getObject?.(name)?.fields,
            assertScopeRunnable: assertLabelScopeRunnable,
            aggregate: executeAggregate,
            recordReader,
            logger: ctx.logger,
          })
        : undefined,
    };

    // ADR-0037 P3 — draft data preview: resolve the PENDING seed draft's rows
    // for an object via the kernel protocol (state:'draft' read — a published
    // seed's rows are already in the real table and must NOT overlay). Lazy
    // service lookup so plugin order doesn't matter; null ⇒ no pending seed ⇒
    // queryDataset falls through to live data.
    const draftRowsResolver = async (objectName: string): Promise<Record<string, unknown>[] | null> => {
      type ProtocolLike = {
        getMetaItems?(req: { type: string; previewDrafts?: boolean }): Promise<unknown>;
        getMetaItem?(req: { type: string; name: string; state?: string; packageId?: string }): Promise<unknown>;
      };
      let protocol: ProtocolLike | undefined;
      try {
        protocol = ctx.getService<ProtocolLike>('protocol');
      } catch { return null; }
      if (!protocol?.getMetaItems || !protocol.getMetaItem) return null;
      const res = await protocol.getMetaItems({ type: 'seed', previewDrafts: true }).catch(() => null);
      const list = Array.isArray(res)
        ? res
        : (res && typeof res === 'object' && Array.isArray((res as { items?: unknown[] }).items)
          ? (res as { items: unknown[] }).items
          : []);
      const rows: Record<string, unknown>[] = [];
      let pending = false;
      for (const entry of list) {
        const body = ((entry as { item?: unknown })?.item ?? entry) as { name?: string; object?: string; _packageId?: string } | null;
        if (!body?.name || body.object !== objectName) continue;
        // Only a PENDING draft row qualifies; getMetaItem({state:'draft'})
        // throws NO_DRAFT when the seed is already published.
        // [#42669] The read names the package the list says the entry is of:
        // two packages may each hold a seed of one name, listed as two
        // entries, and a read naming none is refused there, so both drafts
        // went missing from the preview. Only NO_DRAFT means "no pending
        // draft": any other failure is thrown, for `queryDataset` to report,
        // never read as a preview without that seed's rows.
        const draft = await protocol.getMetaItem({
          type: 'seed',
          name: body.name,
          state: 'draft',
          ...(typeof body._packageId === 'string' ? { packageId: body._packageId } : {}),
        }).catch((error: unknown) => {
          if ((error as { code?: unknown } | null)?.code === 'NO_DRAFT') return null;
          throw error;
        });
        const draftBody = (draft as { item?: { records?: unknown[] } } | null)?.item;
        if (!draftBody) continue;
        pending = true;
        for (const r of Array.isArray(draftBody.records) ? draftBody.records : []) {
          if (r && typeof r === 'object') rows.push(r as Record<string, unknown>);
        }
      }
      return pending ? rows : null;
    };

    // Temporal storage-form coercion (fixes the SQLite datetime "No rows" bug).
    // The raw-SQL strategy binds dashboard relative-date tokens (already expanded
    // to ISO strings) directly, bypassing the driver's CRUD coercion. Delegate to
    // the driver — the single source of truth for the on-disk storage convention —
    // so a `Field.datetime` comparand is canonicalised to the SAME form the write
    // path stores, while `Field.date` text and native-timestamp (Postgres)
    // columns pass through unchanged. Resolved at call time so plugin-init order
    // does not matter.
    //
    // ⛔ What that form IS is stated in exactly one place —
    // `AnalyticsServiceConfig.coerceTemporalFilterValue`'s storage-reality block
    // in `analytics-service.ts` (#16737). Do not restate it here; this comment
    // used to say "becomes epoch ms on SQLite", which stopped being true when
    // #3912 made canonical UTC text the one stored form.
    const coerceTemporalFilterValue = (
      objectName: string,
      fieldName: string,
      value: unknown,
    ): unknown => {
      try {
        const svc = ctx.getService<DataEngineLike>('data');
        const driver: TemporalDriverSurface | undefined = svc?.getDriverForObject?.(objectName);
        if (driver && typeof driver.temporalFilterValue === 'function') {
          return driver.temporalFilterValue(objectName, fieldName, value);
        }
      } catch {
        // No data engine / driver, or it doesn't support coercion — leave the
        // value as-is (today's behaviour; safe for text/native-timestamp paths).
      }
      return value;
    };

    // The column half of the same fix (#3912), and the half that is CONDITIONAL.
    // A SQLite `Field.datetime` column written before the canonical convention
    // can still hold a mix — INTEGER epoch from a `Date` write next to text from
    // a REST/JSON write — so coercing the comparand alone matched whichever half
    // the writer produced and returned an empty window for the other. Ask the
    // driver for the column expression that normalises both; on a converged
    // column, and on every dialect with a real temporal type, it answers with the
    // bare column and the comparison stays indexable.
    //
    // ⛔ Same rule as the hook above: the storage reality is stated once, on
    // `AnalyticsServiceConfig.coerceTemporalFilterValue` (#16737). This comment
    // used to assert the mixed form as the steady state; it is the transitional
    // one.
    const coerceTemporalFilterColumn = (
      objectName: string,
      fieldName: string,
      columnSql: string,
    ): string => {
      try {
        const svc = ctx.getService<DataEngineLike>('data');
        const driver: TemporalDriverSurface | undefined = svc?.getDriverForObject?.(objectName);
        if (driver && typeof driver.temporalFilterColumnSql === 'function') {
          return driver.temporalFilterColumnSql(objectName, fieldName, columnSql);
        }
      } catch {
        // Same tiering as above — an unresolvable driver emits the bare column,
        // which is today's behaviour and correct on every non-mixed dialect.
      }
      return columnSql;
    };

    /**
     * [#15684] The dialect that will EXECUTE what the three SQL compilers emit.
     *
     * Asked of the DRIVER that owns the object, through the same
     * `getDriverForObject` seam the two temporal hooks above use, because the
     * driver is the single source of truth for its own dialect — recomputing
     * it here from a datasource config would be a second implementation
     * drifting one knex spelling behind the driver's own emission sets.
     *
     * `undefined` on every tier that cannot answer — no data engine, a driver
     * that names no dialect (OData), a throw — and `undefined` keeps
     * the plain `LIKE`, which is exactly the pre-#15684 behaviour.
     *
     * [#16206] ⭐ A FIFTH tier that cannot answer, and the reason this is not a
     * verbatim pass-through: `SqlDriver.dialectName` is a FOUR-name vocabulary
     * whose fourth name is `'unknown'` — that driver's own "I cannot say", which
     * is what it returns for a client it does not model (`'mariadb'`, left
     * unrecognised on purpose by #11756). The config hook's accept set is the
     * other THREE, so handing `'unknown'` on verbatim would present a driver
     * behaving correctly as a host answering out of contract, and every such
     * deployment would carry a warning about itself. ⇒ The residue is
     * translated to this hook's own spelling for the same thing, `undefined`.
     * The dialect the compilers end up with is unchanged either way.
     */
    const sqlDialect = (objectName: string): AcceptedSqlDialect | undefined => {
      try {
        const svc = ctx.getService<DataEngineLike>('data');
        const driver = svc?.getDriverForObject?.(objectName) as DialectNamingDriver | undefined;
        const named = driver?.dialectName;
        return asAcceptedSqlDialect(typeof named === 'string' ? named : undefined);
      } catch {
        // Same tiering as the temporal hooks: an unresolvable driver keeps the
        // dialect-blind construct, which is today's behaviour.
        return undefined;
      }
    };

    /**
     * [#21441] The expression the driver that owns the object groups a
     * date-bucketed dimension by, as SQL text: what `ObjectQLStrategy.generateSql`
     * echoes for the bucket. Asked of the DRIVER through the same
     * `getDriverForObject` seam `sqlDialect` uses, so the driver stays the
     * single source of its bucketing and no second table lives here.
     *
     * `undefined` on every tier that cannot answer: no data engine, a driver
     * without the member (OData), a granularity the driver leaves to
     * the engine's in-memory bucketing (it answers `null`), a throw. On
     * `undefined` the echo refuses the bucket (#21647): it prints a bucket in
     * no expression but the one answered here.
     *
     * [#33697] `timezone`, when given, is the resolved area/location zone the
     * engine pushes a zoned bucket down with; the driver answers the zoned
     * expression it groups by, or nothing where it buckets no zone (the engine
     * buckets that zone in memory there).
     */
    const dateBucketSql = (objectName: string, field: string, granularity: string, timezone?: string): string | undefined => {
      try {
        const svc = ctx.getService<DataEngineLike>('data');
        const driver = svc?.getDriverForObject?.(objectName) as DateBucketingDriver | undefined;
        if (typeof driver?.dateBucketSql !== 'function') return undefined;
        const rendered = timezone === undefined
          ? driver.dateBucketSql(objectName, field, granularity)
          : driver.dateBucketSql(objectName, field, granularity, timezone);
        return typeof rendered === 'string' && rendered !== '' ? rendered : undefined;
      } catch {
        return undefined;
      }
    };

    /**
     * [#36190] Which class of JSON column `field` on `objectName` is on this
     * deployment, asked of the DRIVER that stores the object through the same
     * `getDriverForObject` seam `sqlDialect` uses: the driver alone knows
     * whether its single-value media columns are still JSON (the ADR-0104
     * window). Only the two classes the refusal words are passed on;
     * `undefined` on every tier that cannot answer (no data engine, a driver
     * without the member, a throw), which leaves the column unjudged.
     */
    const jsonColumnFieldClass = (objectName: string, field: string): JsonColumnFieldClass | undefined => {
      try {
        const svc = ctx.getService<DataEngineLike>('data');
        const driver = svc?.getDriverForObject?.(objectName) as JsonColumnClassifyingDriver | undefined;
        if (typeof driver?.jsonColumnFieldClass !== 'function') return undefined;
        const answered = driver.jsonColumnFieldClass(objectName, field);
        return answered === 'single-value-media' || answered === 'multi-value-or-json' ? answered : undefined;
      } catch {
        return undefined;
      }
    };

    /**
     * [#21080] The data engine's answer to "is a middleware registered for
     * this object?" (`IObjectQLEngine.hasObjectMiddleware`), resolved per call
     * like every bridge above, so plugin order does not matter.
     *
     * Asked by `NativeSQLStrategy`, which runs no engine operation and so no
     * engine middleware: it declines an object this answers `true` for, and the
     * engine serves it. It FAILS CLOSED: no engine, or an engine without the
     * member, answers `undefined`, which declines too. The cost of that tier is
     * the native path for every object on such an engine — its queries are
     * served by the ObjectQL strategy, and a query that strategy cannot serve
     * is refused. Said once, at `warn`: the answers stay correct, only the
     * fast path is gone.
     */
    let reportedEngineWithoutMiddlewareAnswer = false;
    const hasObjectMiddleware = (objectName: string): boolean | undefined => {
      let svc: DataEngineLike | undefined;
      try {
        svc = ctx.getService<DataEngineLike>('data');
      } catch {
        return undefined;
      }
      if (!svc) return undefined;
      if (typeof svc.hasObjectMiddleware === 'function') return svc.hasObjectMiddleware(objectName);
      if (!reportedEngineWithoutMiddlewareAnswer) {
        reportedEngineWithoutMiddlewareAnswer = true;
        ctx.logger.warn(
          `[Analytics] The "data" engine has no hasObjectMiddleware (IObjectQLEngine.hasObjectMiddleware), so ` +
            `NativeSQLStrategy cannot tell which objects carry a middleware registered for them (first asked: ` +
            `"${objectName}"). It declines every query, and the ObjectQL strategy serves them through the engine, ` +
            `where those middlewares run; a query that strategy cannot serve is refused. Register ObjectQLPlugin's ` +
            `engine as "data" to keep the native path for objects without one. Reported once.`,
        );
      }
      return undefined;
    };

    /**
     * [ADR-0155 D4, plan step 5, #35946] The engine seam's recognition of D4's
     * two classes for a fixed-read leaf a read scope carries
     * (`IObjectQLEngine.fixedReadLeafClassOf`), resolved per call like
     * `hasObjectMiddleware` above, and handed on as the engine gave it: a
     * class, or `null` for neither, the one answer on which `NativeSQLStrategy`
     * compiles the leaf.
     *
     * It FAILS CLOSED: no engine, a `getService` throw, or an engine without
     * the member answers `undefined` ("cannot say"). The strategy declines
     * every answer but `null` to the engine path, so that tier declines, as a
     * class and a throw do, and so does a member that does not keep the
     * contract (one answering `undefined` for neither, say). ⛔ No copy of either class here (D4: "restates none"). An engine
     * without the member is said once, at `warn`: the rows stay correct, only
     * the native path for a scope carrying the leaf is gone.
     */
    let reportedEngineWithoutLeafClassAnswer = false;
    const fixedReadLeafClassOf: NonNullable<AnalyticsServiceConfig['fixedReadLeafClassOf']> = (leaf) => {
      let svc: DataEngineLike | undefined;
      try {
        svc = ctx.getService<DataEngineLike>('data');
      } catch {
        return undefined;
      }
      if (!svc) return undefined;
      if (typeof svc.fixedReadLeafClassOf !== 'function' && !reportedEngineWithoutLeafClassAnswer) {
        reportedEngineWithoutLeafClassAnswer = true;
        ctx.logger.warn(
          '[Analytics] The "data" engine has no fixedReadLeafClassOf (IObjectQLEngine.fixedReadLeafClassOf), so ' +
            'NativeSQLStrategy cannot ask the engine whether it may compile a SharedRecordIds leaf in a read scope. It ' +
            'declines every query whose read scope carries one, and the ObjectQL strategy serves it through the engine; ' +
            'a query that strategy cannot serve is refused. Register ObjectQLPlugin\'s engine as "data" to keep the ' +
            'native path for those scopes. Reported once.',
        );
      }
      return svc.fixedReadLeafClassOf?.(leaf);
    };

    const config: AnalyticsServiceConfig = {
      cubes: this.options.cubes,
      logger: ctx.logger,
      queryCapabilities,
      executeRawSql,
      executeAggregate,
      fallbackService,
      getReadScope,
      admitObjectRead,
      getReadableFields,
      getQueryableFields,
      getAllowedRelationships: this.options.getAllowedRelationships,
      coerceTemporalFilterValue,
      coerceTemporalFilterColumn,
      relationshipResolver,
      labelResolver,
      // [#8286] Passed through as authored — `undefined` is "this host did not
      // choose", which the service resolves to development-only. Defaulting it
      // here would be a second copy of that decision, drifting the moment one
      // of the two moves.
      debugSql: this.options.debugSql,
      // Source-field metadata behind the display chains on result columns:
      // the field's FIXED currency and percent scale (`max`, which is what
      // marks whole-percent storage — objectui#3136).
      //
      // [#20091] `defaultCurrency` is relayed ONLY under
      // `currencyConfig.currencyMode === 'fixed'`. That is the spec's own
      // reading of the pair (`CurrencyConfigSchema`, `packages/spec/src/data/
      // field.zod.ts`): only `fixed` pins one currency to the field, and a
      // field without one "uses the tenant default at runtime". `dynamic` —
      // and a config naming no mode, which IS `dynamic` by the schema default —
      // has no field currency, so its `defaultCurrency` (possibly the schema's
      // placeholder `CNY`, materialised by a parse the author never saw) is
      // not relayed and the result column falls through to `ctx.currency`.
      // Decided HERE, at the one producer, so every reader of
      // `sourceFieldMeta().defaultCurrency` inherits one rule — the same one
      // objectui's `resolveFieldCurrency` applies on the field faces
      // (objectstack-ai/objectui#10461). Mode is compared rather than
      // defaulted: the registry stores what it was handed, so a raw
      // registration arrives with no `currencyMode` key at all, and a parsed
      // one with `'dynamic'` — both are "not fixed".
      //
      // [#17560] A formula field's declared `returnType` was relayed here too
      // (#16236) for one reader — `measureResultType`'s `formula` branch. That
      // branch is retired: decision batch #127 refused `min` / `max` over
      // `formula` on the compatibility table's storage ground, so the pair no
      // longer reaches a response for a type to describe. ⛔ Carrying the key
      // on regardless would relay metadata into a seam nothing reads.
      //
      // [#20445] `multiple` IS read: with `type` it is the field's declared
      // value shape, the input of the `$empty` operator's per-type expansion
      // on the three SQL compilers (`declaredValueShape`). Relayed as the
      // field declares it, so a `multiple: true` lookup is list-valued there
      // exactly as it is in `driver-sql`'s storage.
      sourceFieldMeta: (object: string, field: string) => {
        const f = dataEngine()?.getObject?.(object)?.fields?.[field] as
          | {
              type?: string;
              multiple?: boolean;
              max?: number;
              scale?: number;
              currencyConfig?: {
                currencyMode?: string;
                defaultCurrency?: string;
                currencyField?: string;
                homeAmount?: { field?: string };
              };
              unitConfig?: { unitMode?: string; unitField?: string };
            }
          | undefined;
        if (!f) return undefined;
        const fixedCurrency = f.currencyConfig?.currencyMode === 'fixed'
          ? f.currencyConfig.defaultCurrency
          : undefined;
        // [ADR-0144 D2] …and `currencyField` ONLY under `currencyMode ===
        // 'record'`, by the same rule: the spec reads the pointer under that
        // mode alone (`CurrencyConfigSchema` refuses it under the other two).
        const recordCurrencyField = f.currencyConfig?.currencyMode === 'record'
          ? f.currencyConfig.currencyField
          : undefined;
        // [ADR-0144 D6, #27195] …and the home field beside it, which the cube
        // door's refusal names as the consolidated-total remedy.
        const homeAmountField = recordCurrencyField !== undefined
          ? f.currencyConfig?.homeAmount?.field
          : undefined;
        // …and the declared mode, ONLY when a `currencyConfig` is declared: a
        // `summary` is money only by that declaration (`CurrencyConfigSchema`:
        // "Absent: dynamic mode, and no currency on a summary"), and the two
        // keys above answer the same for a `dynamic` summary and one that
        // declares nothing. A declared config with no mode is `dynamic`, the
        // schema's default, compared as the keys above are rather than parsed.
        const declaredCurrencyMode = f.currencyConfig != null && typeof f.currencyConfig === 'object'
          ? (f.currencyConfig.currencyMode ?? 'dynamic')
          : undefined;
        // [ADR-0158 U7 R1] …and a quantity's `unitField` ONLY under
        // `unitMode: 'record'` on a `number`, the one shape the spec reads it
        // under: the cube door's record-unit judgment groups by it.
        const recordUnitField = f.type === 'number' && f.unitConfig?.unitMode === 'record'
          && typeof f.unitConfig.unitField === 'string' && f.unitConfig.unitField !== ''
          ? f.unitConfig.unitField
          : undefined;
        return {
          type: f.type,
          multiple: f.multiple === true,
          max: f.max,
          scale: resolveFieldScale(f),
          defaultCurrency: fixedCurrency,
          currencyField: recordCurrencyField,
          homeAmountField,
          currencyMode: declaredCurrencyMode,
          unitField: recordUnitField,
        };
      },
      // #5033 — the datasource an object is bound to, used ONLY to name the
      // actual cause when a dataset's SQL references a table that is not on the
      // datasource the query was routed to. Undefined ⇒ the object rides the
      // default datasource (or the engine cannot answer), and the diagnostic
      // says so rather than inventing a name.
      //
      // [#5288] Asked of the ENGINE's resolver, not of the object's declaration.
      // `getObject(name).datasource` is the declared value — step 1 of the five
      // `getDriver` routes by — so an object placed by a `datasourceMapping`
      // rule, by the ADR-0057 §3.6 lifecycle split, or by its package's
      // `defaultDatasource` answered `'default'`, and the diagnostic named a
      // database the rows are not in. Recomputing those rules here instead would
      // be the second implementation `resolveMappedDatasource` (#4462) exists to
      // prevent: it drifts by one step, silently, and the drift only surfaces as
      // an error message pointing at the wrong database.
      getObjectDatasource: (objectName: string) => dataEngine()?.resolveEffectiveDatasource?.(objectName),
      // [#15684] The executing driver's own dialect — see `sqlDialect` above.
      sqlDialect,
      // [#21441] The executing driver's own bucket expression — see
      // `dateBucketSql` above.
      dateBucketSql,
      // [#36190] The storing driver's JSON-column class — see
      // `jsonColumnFieldClass` above.
      jsonColumnFieldClass,
      // [#19995, ruling C] The executing engine's own `where` admission — see
      // `judgeFilter` beside the `executeAggregate` auto-bridge above.
      judgeFilter,
      // [relation group join] The executing engine's relation group join —
      // see beside the `executeAggregate` auto-bridge above.
      executeRelationGroupAggregate,
      // [order and cut] The executing engine's order and cut — see beside
      // the `executeAggregate` auto-bridge above.
      executeOrderCutAggregate,
      // [#21080] The data engine's per-object middleware answer — see
      // `hasObjectMiddleware` above. Wired whoever executes raw SQL: the
      // middlewares live in the engine either way.
      hasObjectMiddleware,
      // [ADR-0155 D4, #35946] The engine seam's class recognition for a
      // fixed-read leaf — see `fixedReadLeafClassOf` above.
      fixedReadLeafClassOf,
      // ADR-0062 D6 — a federated object carries an `external` block (ADR-0015).
      // Reported so NativeSQLStrategy declines it (its hand-compiled FROM would
      // hit the wrong physical table) and the driver-correct ObjectQL path runs.
      isExternalObject: (objectName: string) => {
        const obj = dataEngine()?.getObject?.(objectName);
        return isFederatedObject(obj);
      },
      // [#3867] Existence probe for the cube auto-inference gate. Reads the
      // same schema registry the data path's #3770 gate consults, through the
      // engine accessor this bridge already uses above — so "which objects
      // exist" has one answer across /data and /analytics.
      //
      // `dataEngine()` resolves lazily and may be absent entirely (analytics
      // installed without a data engine). Reporting `false` there would 404
      // every cube, so an unresolvable engine reports `true` — "cannot answer,
      // do not block" — mirroring the tiering #3770 took on the data path.
      isRegisteredObject: (name: string) => {
        const engine = dataEngine();
        if (!engine) return true;
        return engine.getObject?.(name) != null;
      },
      // [#4437, #5520] Field names for the two source-field gates — measures
      // (#4437) and dimensions/timeDimensions (#5520). Read from the
      // SAME schema registry `isRegisteredObject` above consults (and the data
      // path's #4315 gate reads), so "which fields exist" has one answer across
      // /data and /analytics. `undefined` — no engine, unknown object, or an
      // object with no field map (an external datasource whose columns are not
      // mirrored locally) — means "cannot answer", and the gate stands down.
      getObjectFieldNames: (objectName: string) => {
        const fields = dataEngine()?.getObject?.(objectName)?.fields;
        if (!fields || typeof fields !== 'object') return undefined;
        const names = Object.keys(fields);
        return names.length > 0 ? names : undefined;
      },
      // The generic-exit declarations (`api-exposure-door.ts`): the object's
      // `enable` block and field map, read from the SAME schema registry the
      // data door's exposure gate and its `internal` strip read, so "is this
      // object exposed, is this field internal" has one answer across `/data`
      // and `/analytics`. Access-narrowing, so it fails CLOSED: unlike the two
      // existence probes above, an engine that cannot answer is a THROW (the
      // query is refused), never "nothing declared" — `ObjectQLPlugin`'s engine,
      // registered as "data", is the one place the declarations live.
      getObjectDeclaration: (objectName: string) => {
        const engine = dataEngine();
        if (!engine) {
          throw new Error(
            'no "data" engine with getObject() is registered, so the object\'s exposure declaration cannot ' +
              'be read. Register ObjectQLPlugin\'s engine as "data".',
          );
        }
        return engine.getObject?.(objectName) as { enable?: unknown; fields?: unknown } | undefined;
      },
      // [#35525] The registry's disabled-package predicate — the ONE the data
      // route asks (`isObjectOfDisabledPackage`) before it answers `404
      // OBJECT_PACKAGE_DISABLED` — read through core's accessor over the SAME
      // engine's registry, per call (a disable is reversible and nothing is
      // cached). An engine or registry that cannot answer hides nothing, as on
      // the data route. Every object a query reads is asked, for every caller.
      isObjectPackageDisabled: (objectName: string) =>
        registryObjectPackageDisabled((dataEngine() as { registry?: unknown } | undefined)?.registry)(objectName),
      // The fields a disabled package's extension adds to the object, from the
      // SAME registry, per call (a disable is reversible). Asked only after a
      // field gate refused a field the served object lacks, so its sentence
      // can name that package instead of calling the field a typo. A registry
      // that cannot answer, or throws, leaves the typo sentence.
      getWithheldExtensionFields: (objectName: string) => {
        const registry = (dataEngine() as { registry?: { getWithheldExtensionFields?: unknown } } | undefined)?.registry;
        const read = registry?.getWithheldExtensionFields;
        return typeof read === 'function'
          ? (read.call(registry, objectName) as Readonly<Record<string, { packageId: string }>> | undefined)
          : undefined;
      },
      // …and whether THIS caller may be told such a field exists. The object
      // schema keeps a `_withheldFields` entry by two answers of the security
      // service, and the service asks both, for the object that owns the
      // field: this one, `getMetadataReadableWithheldFields`, and the object's
      // read admission, `admitObjectRead` above (its `canReadObject`, or
      // `explain` where it has none). Resolved per call, as the other security
      // bridges are. A lookup that throws, a service without the member, or
      // any answer it does not give is "not admitted": the query is refused
      // either way, and only the package sentence is kept back, so nothing
      // here may refuse in its place.
      getMetadataReadableWithheldFields: async (objectName: string, context?: ExecutionContext) => {
        let svc: { getMetadataReadableWithheldFields?(object: string, context?: ExecutionContext): Promise<string[] | undefined> } | undefined;
        try {
          svc = ctx.getService<typeof svc>('security');
        } catch {
          return undefined;
        }
        return typeof svc?.getMetadataReadableWithheldFields === 'function'
          ? svc.getMetadataReadableWithheldFields(objectName, context)
          : undefined;
      },
      draftRowsResolver,
    };

    if (autoBridgedReadScope && securityPresentAtInit) {
      ctx.logger.info('[Analytics] Auto-bridged getReadScope → "security" service (getReadFilter)');
    } else if (autoBridgedReadScope) {
      // The bridge IS wired and will resolve at call time — this is only a
      // heads-up that security had not registered yet at our init. If no
      // security service ever registers, the in-repo kernels throw on the
      // per-query lookup and the query is REFUSED, fail-closed (UNUSABLE) —
      // the declared answer for a deployment with no security service.
      ctx.logger.info(
        '[Analytics] getReadScope bridged to the "security" service; that service is not ' +
        'registered yet at init and will be resolved per query (plugin order is not significant).',
      );
    } else if (!getReadScope) {
      ctx.logger.warn(
        '[Analytics] No getReadScope configured and no "security" service with getReadFilter found — ' +
        'analytics queries will NOT enforce tenant/RLS scoping (ADR-0021 D-C). ' +
        'Supply getReadScope or register a security service in multi-tenant deployments.',
      );
    }

    if (autoBridgedReadAdmission && securityPresentAtInit) {
      ctx.logger.info(
        '[Analytics] Auto-bridged admitObjectRead → "security" service (canReadObject, ' +
        'falling back to explain) — every analytics door now asks the object-level ' +
        'read grant the engine middleware asks, ahead of the strategy chain.',
      );
    } else if (autoBridgedReadAdmission) {
      // [#22154] A heads-up, not a verdict — the same situation the read-scope
      // sibling above logs at `info`. The bridge resolves per query, and
      // plugin-security registers the service in its start(), after this
      // init. A query that needs the gate and finds no service is REFUSED at
      // `error` on the in-repo kernels (they throw on the miss: UNUSABLE); only
      // a context that answers the miss with nothing admits it, with one WARN
      // (ABSENT). See the bridge.
      ctx.logger.info(
        '[Analytics] admitObjectRead bridged to the "security" service; that service is not ' +
        'registered yet at init and will be resolved per query (plugin order is not significant).',
      );
    }

    if (autoBridged) {
      ctx.logger.info('[Analytics] Auto-bridged executeAggregate → "data" service (IDataEngine)');
    }
    if (autoBridgedRawSql) {
      ctx.logger.info('[Analytics] Auto-bridged executeRawSql → "data" service (IDataEngine.execute)');
    }

    this.service = new AnalyticsService(config);

    // Register or replace the analytics service
    if (fallbackService) {
      ctx.replaceService('analytics', this.service);
    } else {
      ctx.registerService('analytics', this.service);
    }

    if (this.options.debug) {
      ctx.hook('analytics:beforeQuery', async (query: unknown) => {
        ctx.logger.debug('[Analytics] Before query', { query });
      });
    }

    ctx.logger.info('[Analytics] Service initialized');
  }

  async start(ctx: PluginContext): Promise<void> {
    if (!this.service) return;

    // Notify other plugins that analytics is ready
    await ctx.trigger('analytics:ready', this.service);

    ctx.logger.info(
      `[Analytics] Service started with ${this.service.cubeRegistry.size} cubes: ` +
      `${this.service.cubeRegistry.names().join(', ') || '(none)'}`,
    );
  }

  async destroy(): Promise<void> {
    this.service = undefined;
  }
}
