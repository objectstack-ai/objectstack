// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type {
  IAnalyticsService,
  AnalyticsQuery,
  AnalyticsResult,
  CubeMeta,
  DatasetSelection,
} from '@objectstack/spec/contracts';
import { isVirtualSearchField, percentScaleOf, referenceTargetOf, AggregationFunction, type Cube, type FilterCondition, type FixedReadLeaf } from '@objectstack/spec/data';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { Dataset, DatasetMeasure } from '@objectstack/spec/ui';
// [#6761] The ONE shared `I18nLabel → string` resolver (#6765, maintainer
// ruling B). Imported, never re-implemented: a private twin here is exactly the
// fork the ruling exists to prevent — it would render the same authored map
// differently from objectui's `pickLocalized` with neither end erroring.
import { resolveI18nLabel } from '@objectstack/spec/ui';
import type { Logger } from '@objectstack/spec/contracts';
import {
  createLogger,
  getEnv,
  bucketKeyToCalendarRange,
  zonedDateStartToUtcMs,
  // [#12230] The ONE evaluator of the `{token}` filter vocabulary
  // (framework#3582) — imported, never re-implemented, so the analytics doors
  // and the ObjectQL engine cannot disagree about what a placeholder means.
  filterTokenContextFrom,
  resolveFilterTokens,
  type FilterTokenResolutionContext,
  type JsonColumnFieldClass,
} from '@objectstack/core';
// [#6615] The Postgres `"x" of relation "y"` phrase, owned once. This is the
// only reason this package depends on `@objectstack/types` — see the module's
// docblock for why the edge is acyclic and why it was worth adding.
import { matchMissingColumnOfRelation } from '@objectstack/types';
import {
  assertQueryReadRows,
  planQueryReadWindow,
  resolveQueryReadLimits,
  type QueryReadRequest,
} from '@objectstack/types';
import { CubeRegistry } from './cube-registry.js';
import { createDatasetTools, type DatasetTools, type DatasetToolsDeps } from './dataset-tools.js';
import { cubeNotFoundError, isCubePublic } from './cube-visibility.js';
import { cubeNameRequiredError } from './cube-name-refusal.js';
// The object-level read admission asked at this door, ahead of every strategy
// — the layer the raw-SQL path could not inherit from the engine. See that
// module's header for the request that reached the database without it.
import {
  assertObjectsReadable,
  type ObjectReadAdmissionProvider,
} from './read-admission.js';
// [commit 54b3d1d4a] The ROW-scope half's refusal envelope — the sibling of the
// object-level `readAdmissionDeniedError` above, and the reason a fail-closed
// row-scope denial can no longer be re-judged by its wording.
import { readScopeUnresolvedError } from './read-scope-refusal.js';
// [#20917] …and the FIELD-level half, asked at the same door right after it:
// every member a query names, judged against the caller's readable fields.
import {
  assertNamedFieldsReadable,
  assertCallerMembersJudgeable,
  fieldReadUnjudgeableError,
  mayTellOfField,
  type QueryableFieldsProvider,
  type NamedField,
  type NamedRead,
  type FieldReadRole,
  type ReadableFieldsProvider,
} from './field-read-admission.js';
// [#21120] The stored-metadata-body door refusal — a query naming the stored
// body column of `sys_metadata` / `sys_metadata_history` as a member is refused
// here, on the one family seam, before any strategy runs.
import { storedMetadataBodyAnalyticsRefusal } from './stored-metadata-body-refusal.js';
// The generic-exit declarations — `enable` (ADR-0049) and a field's `internal`
// flag — asked at this door as every other door asks them.
import {
  assertDefinitionExposed,
  assertNoWithheldFieldNamed,
  assertObjectsExposed,
  assertObjectsOfServedPackages,
  servesLabelTarget,
  type ObjectDeclarationProvider,
  type ObjectPackageDisabledProbe,
  type RegisteredDefinitionKind,
} from './api-exposure-door.js';
// [#15768] The measure result-type rule — which aggregates return a value of
// the aggregated field's own type, and which are numeric whatever they read.
// Owned in its own module so the enumerated verdict per `AggregationFunction`
// member has one home rather than being inlined at the enrichment site.
import { measureResultType } from './measure-result-type.js';
// [#21044] …and the table that rule asks first, asked at the cube door too:
// a measure whose aggregate × field-type pair it refuses is refused in
// `ensureCube`, ahead of both strategies, as the dataset door refuses it at
// compile.
import { assertCubeMeasureFieldTypesAccepted, type MeasureColumn } from './cube-measure-field-type-door.js';
import { AMOUNT_AGGREGATES, assertRecordCurrencyAggregatesGrouped, ungroupedRecordCurrency } from './cube-record-currency-door.js';
import { assertRecordUnitAggregatesGrouped, ungroupedRecordUnit } from './cube-record-unit-door.js';
import type { NotAddedReasonOf } from './totals-not-added.js';
import type { AnalyticsStrategy, AnalyticsDriverCapabilities, StrategyContext, DatasetScopedStrategyContext, DatasetScope, DurationMeasureSpec, FixedReadLeafClassAnswer, ReadScopeFilterJudge } from './strategies/types.js';
import { fixedReadLeafRefusalSinkOf } from './read-scope-sql.js';
import { NativeSQLStrategy } from './strategies/native-sql-strategy.js';
import { ObjectQLStrategy, aggregateGroupKeys, aggregateObjectOf, resolveCubeFieldName } from './strategies/objectql-strategy.js';
import { declaredCubeMemberKey } from './cube-member-key.js';
// [#5669] The `where` source-field gate reads the filter tree through the SAME
// pair the strategies compile it with, so "the field the gate saw" and "the
// column that reached SQL" cannot be two different things.
import {
  normalizeAnalyticsFilterTree,
  collectFilterLeaves,
  isNestedRelationCondition,
  lowerAnalyticsWhere,
  conjunctFieldKeys,
  findNestedRelationCondition,
  NO_DATETIME_COLUMNS,
} from './strategies/filter-normalizer.js';
import { findCrossFieldComparand, isFieldReference } from './comparand-shape.js';
import { compileDataset, unbackedRelationshipPath, type CompiledDataset, type RelationshipResolver } from './dataset-compiler.js';
import { amountCurrencyOf, measureCurrencyResolver, type DeclaredCurrency } from './measure-currency-coherence.js';
import { authoredFilterKey, bindDatasetFiltersToObjectFields } from './dataset-filter-field-binding.js';
import { assertDateRangesInOrder } from './date-range-order.js';
import { balanceDrillBounds, drillWindowBounds } from './drill-window.js';
import {
  DatasetExecutor,
  declaredDefaultGranularity,
  expandSelectedMeasures,
  resolveDimensionGranularity,
  resolveSelectionTokens,
  type ComparisonReadRequest,
  type DateGranularityValue,
} from './dataset-executor.js';
import { zeroDecimalsFor, type ZeroDecimals } from './zero-rows.js';
import { measureDrillScopes, type MeasureSource } from './drill-scope.js';
import { nestRelationshipPaths } from './strategies/cross-object-where.js';
import { groupCountRequestOf, withGroupCountRequest, type GroupCountRequest } from './dataset-group-count.js';
import { noteRowRestriction, type RelatedReach, type RowRestrictionRequest } from './dataset-row-restriction.js';
import {
  resolveDimensionLabels,
  createOrderLabelResolver,
  answerFilterOptionLabels,
  answerNotAnOption,
  withLabelFetchCache,
  withServedLabelTargets,
  type DimensionLabelDeps,
  type FilterOptionLabelRequest,
  type NotAnOptionRequest,
} from './dimension-labels.js';
import { answerReferenceValues } from './filter-reference-values.js';
import { evaluateAnalyticsQueryOverRows, lowerPreviewRowFilters } from './preview-evaluator.js';
import { assertDatasetGroupColumnsDistinct } from './dataset-group-column-door.js';
import { assertDatasetDateBucketsTemporal, assertDatasetGroupTargetsStored } from './dataset-date-bucket-door.js';
// [#25778] The one lookup of a dataset duration measure by name.
import { durationMeasureIn } from './duration-measure-sql.js';
import { assertBalanceApplied, assertBalancePeriodInOrder, type BalanceReadRequest } from './balance-measure.js';
import { assertReverseSignApplied } from './reverse-sign-measure.js';
import { scopedMeasureFilter, scopedMeasureKey } from './scoped-measure-key.js';
// [#5918] The measure mint refuses a dotted member through the SAME constructor
// the strategies' member-level refusals use — `INVALID_FIELD` / 400, naming the
// member as the request spelled it (see `dataset-refusal.ts`'s header for why
// that code and not `DATASET_INVALID`).
import { invalidMemberError } from './dataset-refusal.js';
// [ADR-0021, ADR-0149 D1] The closed-member rule every dataset face reads.
import { undeclaredMembersRefusal, undeclaredSelectionMembers } from './dataset-declared-members.js';
// [#20807] A grouped dimension on a structured-JSON field is refused in
// `ensureCube`, ahead of both strategies, naming the member the caller wrote.
import { assertNoStructuredJsonDimension } from './structured-json-dimension-door.js';
import { assertOrderKeysSelected, projectedDimensions } from './order-key-door.js';
// [#16206] The `sqlDialect` hook's DECLARED accept set, and the predicate that
// says whether a host answered outside it. Both live next to the membership set
// the compilers read, so the contract has one definition and this file states
// it rather than restating it.
import { ACCEPTED_SQL_DIALECTS, isUnrecognisedSqlDialectAnswer, type AcceptedSqlDialect } from './text-match-sql.js';
// [#20986] The one resolver of the object a relationship-path hop reads. The
// door's field gate and its admitted and scoped set read it here; both
// strategies read it through the context's `relationshipReference`. [#21129]
// So do the measure × field-type door and the measure result type, for the
// object a relationship-path measure column is declared on.
import { columnObjectOf, resolvePathHops, type HopReference, type ResolvedHop } from './hop-object.js';

/**
 * [#5717] Does this error carry an ADR-0112 envelope — i.e. did its PRODUCER
 * already classify it?
 *
 * The structural fact, read exactly as `rest-server.ts`'s
 * `/analytics/dataset/query` catch reads it (`envelopeStatus`/`envelopeCode`):
 * a numeric `status` plus a non-empty string `code`. Deliberately the SAME
 * predicate rather than a second dialect of "looks enveloped" — a producer that
 * ships half an envelope has a bug of its own and must be found, not guessed at
 * from either end of the wire.
 *
 * Status RANGE is deliberately not part of it. The 4xx case is the loud one
 * (#5717's own: a `DATASET_INVALID` / 400 refusal must reach the caller as a
 * 400, never as an empty grid), but a DECLARED 5xx — `read-scope-sql.ts`'s
 * `READ_SCOPE_COMPILE_FAILED` / 500 fail-closed refusals — is if anything worse
 * to swallow: an RLS lowering that failed closed, rendered as a confident empty
 * chart, is a server fault nobody is told about. Either way the producer has
 * ANSWERED the classification question, and {@link isMissingSourceError} — a
 * heuristic over DRIVER phrasing — has no business re-opening it.
 */
function hasDeclaredErrorEnvelope(err: unknown): boolean {
  const e = err as { code?: unknown; status?: unknown } | null | undefined;
  return typeof e?.status === 'number' && typeof e?.code === 'string' && e.code.length > 0;
}

/**
 * [#6035] Postgres's MISSING COLUMN wording — the one driver phrase that is a
 * missing-SOURCE phrase by substring while meaning the opposite.
 *
 *   `column "label" of relation "acct" does not exist`   (SQLSTATE 42703)
 *
 * `relation "acct" does not exist` sits inside it verbatim, so both
 * {@link isMissingSourceError} and {@link missingSourceRelation} read it as
 * "the table `acct` is gone" — which would degrade the widget to an empty grid
 * (when `acct` is the dataset's own object) or report a cross-datasource
 * topology error (when it is a joined one). Neither is true: `acct` is right
 * there and a COLUMN NAME IS MISPELLED — precisely the class both docblocks
 * promise to leave as a hard failure.
 *
 * Subtracting it first is the shape `rest-server.ts`'s `mapDataError` has used
 * since #5352 (its `unknownColumn` probe extracts this same phrase ahead of the
 * unknown-object branch, so the REST face answers `400 INVALID_FIELD` rather
 * than `404`; the case is pinned in `rest.test.ts`). This is deliberately that
 * regex rather than a second dialect of it — the two faces must not disagree
 * about what counts as postgres saying "column".
 *
 * Both quotes are required because postgres always emits them here (its errmsg
 * template is `column "%s" of relation "%s" does not exist`), and requiring
 * them is the safe direction of error: a wording this misses merely keeps
 * today's verdict, while one it over-matches would turn a genuinely missing
 * table into a hard failure and regress #5033's deliberate leniency.
 *
 * [#6615] "Deliberately that regex rather than a second dialect of it" is now
 * enforced rather than asserted: the phrase moved to
 * {@link matchMissingColumnOfRelation} in `@objectstack/types`, which
 * `rest-server.ts`'s `mapDataError` and `metadata`'s `MISSING_TABLE.excludes`
 * also read. The two faces can no longer disagree about what postgres says by
 * one of them being edited. Same pattern, byte for byte — only its owner moved.
 */
function isMissingColumnOfRelation(message: string): boolean {
  return matchMissingColumnOfRelation(message) !== undefined;
}

/**
 * Detect the "backing object/table isn't present in this kernel" class of
 * error so a dataset query can degrade to an empty result instead of failing
 * the widget with a 500. Matches the missing-relation signatures across the
 * drivers ObjectStack runs on (sqlite/libsql, postgres, mysql) plus the
 * framework's own unknown-object signal. Deliberately scoped to MISSING SOURCE
 * (table/object/relation) — not column/syntax errors, which stay hard failures
 * so real query bugs still surface.
 *
 * ⚠️ [#16019] Reached only by a BARE error. A fault an in-repo driver raises
 * DECLARES itself — the typed read exits since #8931 (PR #9273), the raw-SQL
 * path (`SqlDriver.execute`, which the native-SQL strategy runs on) since
 * #16019 — and `queryDataset`'s catch re-throws a declared envelope before
 * this question is asked (#5717 defence B). So a missing backing table raised
 * by `driver-sql`, or by `driver-turso` embedded, does NOT degrade on either
 * strategy: it answers `500 DATABASE_ERROR` at the door. `driver-turso`'s
 * REMOTE transport is the exception and pre-dates this card: its typed exits
 * are undeclared, and `RemoteTransport.aggregate` swallows a missing table
 * into `[]` itself, so on the ObjectQL-aggregate strategy that deployment
 * answers `200` with no rows by the transport's own swallow. What still
 * degrades HERE is an undeclared producer — an embedder's own
 * `executeRawSql`, a bare `Error` from a driver outside this repo, the
 * framework's not-registered signals.
 *
 * ⚠️ It is a heuristic over driver PHRASING, so it is the SECOND question the
 * degradation path asks, never the first: {@link hasDeclaredErrorEnvelope} runs
 * ahead of it (#5717), and only an error whose producer declared nothing is
 * classified by its words here.
 *
 * [#5717] The postgres limb is ANCHORED to postgres's actual wording
 * (`relation "x" does not exist`, relation name quoted or bare) instead of the
 * `includes('relation') && includes('does not exist')` conjunction it used to
 * be. That conjunction matched any sentence carrying both words — including
 * `dataset-compiler.ts`'s `… includes relationship "R" which does not exist on
 * object "O"`, where the "relation" is inside "relationship" and the missing
 * thing is a RELATIONSHIP, not a table. The anchor is the same pattern the
 * sibling {@link missingSourceRelation} already uses for postgres (and the same
 * shape as `packages/types/src/driver-error-classification.ts` — commit 6a180e42d
 * moved it there from `metadata/src/utils/schema-sync-errors.ts`), so "is
 * something missing" and "what is missing" can no longer disagree on this
 * limb.
 *
 * MEASURED over the wordings this repo actually carries — 13 strings: the three
 * driver families' phrasings (including sql-prefixed and schema-qualified
 * forms), the framework's not-registered signals, and this package's own
 * refusals — exactly ONE verdict moves, the compiler refusal above. No driver
 * wording changes, which is what makes this a narrowing rather than a
 * behaviour change for #5033's leniency.
 *
 * [#6035] The residue #5717 left and named here is now closed by
 * {@link isMissingColumnOfRelation}, subtracted BEFORE any limb below runs.
 * The anchor above cannot do it alone, for a reason worth stating plainly: the
 * missing-COLUMN wording literally CONTAINS a well-formed missing-relation
 * wording, so no tightening of "does this say a relation is missing" can ever
 * exclude it — only asking the more specific question FIRST can. That makes the
 * ORDER the fix, not the pattern.
 *
 * [commit 54b3d1d4a] EXPORTED — module-internal still (it is absent from `index.ts`, and
 * this package's `exports` map publishes only that entry, so no consumer can
 * reach it), but reachable from `refusal-wording-collision.test.ts`. That guard
 * asserts no BARE refusal this package raises can be mistaken for a driver
 * saying "the table is gone", and it has to ask THIS predicate: a guard
 * carrying its own copy of the six limbs answers a question about the copy, and
 * would stay green the moment a limb is added here — precisely the drift it
 * exists to catch.
 */
export function isMissingSourceError(err: unknown): boolean {
  const raw = String((err as { message?: unknown })?.message ?? err ?? '');
  // [#6035] Missing COLUMN is not missing SOURCE — the paragraph above promises
  // column errors stay hard failures, and this is where that promise is kept.
  if (isMissingColumnOfRelation(raw)) return false;
  const msg = raw.toLowerCase();
  return (
    msg.includes('no such table') ||      // sqlite / libsql
    /relation\s+[`"']?[A-Za-z0-9_$.]+[`"']?\s+does not exist/i.test(raw) || // postgres
    msg.includes("doesn't exist") ||      // mysql ("table ... doesn't exist")
    msg.includes('not registered') ||     // framework: object not in registry
    msg.includes('unknown object') ||
    msg.includes('is not a registered object')
  );
}

/**
 * #5033 — the relation a missing-source error NAMES, when it names one.
 *
 * `isMissingSourceError` answers "is something missing"; this answers "what".
 * The distinction decides whether the widget may degrade: a dataset whose OWN
 * backing table is absent is a kernel that never mounted the object (degrade —
 * that is the case the graceful path exists for), while a dataset whose
 * *joined* table is absent on the datasource the base object routed to is a
 * cross-datasource dataset, i.e. a topology error that must be reported as
 * itself instead of hiding behind "backing object … is unavailable".
 *
 * Returns the bare relation name (schema/database qualifiers stripped —
 * `mydb.crm_account` → `crm_account`; Prime Directive #6 makes object name =
 * table name, so the result is comparable to a dataset's `object`), or
 * `undefined` when the driver's phrasing carries no name. Unparseable ⇒ the
 * caller keeps today's degradation, never a louder guess.
 *
 * [#6035] It subtracts {@link isMissingColumnOfRelation} for the same reason
 * its sibling does, and the reason is CONSISTENCY rather than a second bug:
 * measured on `origin/main`, the column wording made this function answer
 * `sys_team`, so fixing only "is something missing" would leave the pair
 * DISAGREEING — one saying nothing is missing, the other naming a table. That
 * disagreement is the exact defect #5717 closed on the postgres limb, and
 * re-opening it here would re-arm the same mine one edit away: today this
 * function is only ever called behind a true `isMissingSourceError`, so the
 * guard is unreachable, but "unreachable" is a property of the CALL ORDER at
 * one call site, not of this function. Guarding both keeps the two answers
 * derivable from the wording alone.
 */
function missingSourceRelation(err: unknown): string | undefined {
  const msg = String((err as { message?: unknown })?.message ?? err ?? '');
  if (isMissingColumnOfRelation(msg)) return undefined;
  const patterns = [
    /no such table:\s*[`"'[]?([A-Za-z0-9_$.]+)/i,                        // sqlite / libsql
    /relation\s+[`"']?([A-Za-z0-9_$.]+)[`"']?\s+does not exist/i,        // postgres
    /table\s+[`"']?([A-Za-z0-9_$.]+)[`"']?\s+doesn't exist/i,            // mysql
    /(?:object|table)\s+[`"']([A-Za-z0-9_$.]+)[`"']\s+is not registered/i, // framework
    /unknown object:?\s*[`"']?([A-Za-z0-9_$.]+)/i,
    /[`"']([A-Za-z0-9_$.]+)[`"']\s+is not a registered object/i,
  ];
  for (const re of patterns) {
    const m = re.exec(msg);
    if (m?.[1]) {
      const parts = m[1].split('.').filter(Boolean);
      const bare = parts[parts.length - 1];
      if (bare) return bare;
    }
  }
  return undefined;
}

/**
 * [#4437] A name that is a plain column/table identifier and nothing else.
 * Anything with a dot, a paren, whitespace or an operator is a SQL EXPRESSION
 * (or a cross-object reference) whose parts this layer cannot attribute to a
 * single field — such measures pass the source-field gate untouched.
 */
const BARE_IDENTIFIER = /^[a-z_][a-z0-9_]*$/i;

/**
 * The `cube.dimensions` / `cube.measures` KEY a member resolves to, mirroring
 * the strategies' own `lookupMember` — including its deliberate LAST case: a
 * dotted member that matches no declared key is a synthetic relation traversal
 * handed to the JOIN machinery, which the source-field gates must not judge
 * (hence `undefined`, read as "nothing to check" rather than "undeclared bare
 * column").
 *
 * `kind` is which bags to consult, and it is NOT cosmetic — it is the difference
 * between the two callers' real resolution rules:
 *
 * - `'dimension'` — {@link AnalyticsService.assertDimensionFields}, matching
 *   `NativeSQLStrategy.resolveDimensionSql` / `ObjectQLStrategy.resolveFieldName
 *   (…, 'dimension')`, which look in `cube.dimensions` only.
 * - `'any'` — {@link AnalyticsService.assertWhereFields}, matching the FILTER
 *   member resolution in `NativeSQLStrategy.resolveFieldSql` and
 *   `ObjectQLStrategy.resolveFieldName(…, 'any')`, which fall through to
 *   `cube.measures`. Consulting dimensions only would have made the where gate
 *   reject a query that works on both strategies today: a cube declaring
 *   `measures.revenue = {sql: 'annual_revenue'}` answers
 *   `where: {revenue: {$gt: 100}}` as `annual_revenue > ?`, and a
 *   dimensions-only lookup would have called `revenue` a missing column.
 * - `'measure'` — {@link withDeclaredMeasureFormats}, matching
 *   `lookupMember(…, 'measure')`, which looks in `cube.measures` only: a
 *   measure column must never borrow a same-named dimension's entry.
 *
 * Extracted from #5520's gate so #5669's second caller reads the tree the same
 * way — two open-coded copies of `lookupMember` in one file is exactly how
 * "what the gate sees" and "what reaches SQL" drift apart.
 */
function declaredMemberEntry(
  cube: Cube,
  member: string,
  kind: 'dimension' | 'measure' | 'any',
): { key: string; sql?: unknown } | undefined {
  const bags: Array<Record<string, { sql?: unknown } | undefined>> =
    kind === 'dimension'
      ? [cube.dimensions as Record<string, { sql?: unknown } | undefined>]
      : kind === 'measure'
        ? [cube.measures as Record<string, { sql?: unknown } | undefined>]
        : [
            cube.dimensions as Record<string, { sql?: unknown } | undefined>,
            cube.measures as Record<string, { sql?: unknown } | undefined>,
          ];
  // `key` is spread LAST in every arm: it is the bag key this member RESOLVED
  // to, and a `key` property on the cube entry itself must not shadow it.
  // [#31842] Which key a spelling names is `declaredCubeMemberKey`'s rule, the
  // one both strategies' `lookupMember` read: a dotted member names a declared
  // key only verbatim, behind the cube's own qualifier, or through a flat key
  // over the same relationship path — never by its tail alone.
  for (const bag of bags) {
    const key = declaredCubeMemberKey(cube, bag, member);
    if (key !== undefined) return { ...bag[key], key };
  }
  return undefined;
}

/**
 * The cube KEY a member resolves to (for the rejection's suggestion list) and
 * the bare COLUMN it compiles to — `source: null` meaning "nothing this gate can
 * check", which covers every deliberate stand-down at member level: an
 * expression `sql` (`CASE WHEN …`, `*`), and a dotted relation traversal whose
 * join target the gate cannot see.
 *
 * Shared by the dimension gate (#5520) and the `where` gate (#5669) — see
 * {@link declaredMemberEntry} for why `kind` differs between them.
 */
function resolveMemberSource(
  cube: Cube,
  member: string,
  kind: 'dimension' | 'any',
): { key: string; source: string | null } {
  const entry = declaredMemberEntry(cube, member, kind);
  if (entry) {
    const source = typeof entry.sql === 'string' ? entry.sql.trim() : '';
    return { key: entry.key, source: source && BARE_IDENTIFIER.test(source) ? source : null };
  }
  // Undeclared. A dotted spelling is the relation traversal above; a bare one IS
  // the column the strategies will emit.
  if (member.includes('.')) return { key: member, source: null };
  return { key: member, source: BARE_IDENTIFIER.test(member) ? member : null };
}

/**
 * [#35543] Refuse a `where` member that is empty or blank — `INVALID_FIELD` /
 * 400, the answer `/data` gives the same body — before any strategy compiles it.
 *
 * Such a key names no field and no expression: there is nothing in it for a
 * field gate to judge, which is why every other gate passes it by
 * ({@link namedQueryFields} skips the empty member outright). The empty key
 * then compiled `WHERE  = ?` (500 DATABASE_ERROR) and the blank one reached
 * the field-read gate as an expression (403 PERMISSION_DENIED).
 *
 * ⛔ Only whitespace-only text. A key that is text but no column reference
 * (`amount + 1`) keeps the #21156 shape gate's `PERMISSION_DENIED` / 403: it
 * could read fields, and that gate's verdict is one answer in every tier.
 */
function assertWhereMemberIsFieldName(cube: Cube, member: string): void {
  if (member.trim() !== '') return;
  const err = new Error(
    `Filter member '${member}' in 'where' on cube '${cube.name}' is ${member === '' ? 'an empty' : 'a blank'} key, ` +
      `which names no field. A filter key is a field name or a relationship path ending in one ` +
      `(such as 'account.name'). The query was refused before it reached the database.`,
  ) as Error & { code?: string; status?: number; field?: string; param?: string; member?: string };
  err.code = 'INVALID_FIELD';
  err.status = 400;
  err.field = member;
  err.param = 'where';
  err.member = member;
  throw err;
}

/**
 * What a field gate's refusal may add when a DISABLED package withholds the
 * field it names ({@link AnalyticsServiceConfig.getWithheldExtensionFields}):
 * a sentence naming the package and the re-enable that restores the read, in
 * place of the typo sentence. It lists no fields and asks for no spelling fix:
 * the field is real, stored and still named on purpose, so an edit "fixing" it
 * would delete what re-enabling the package is meant to bring back.
 *
 * The gate throws its own typo refusal with this carried beside it, never in
 * it ({@link carryWithheldDisclosure}), because the gate is synchronous and
 * cannot ask who the caller is. The public door that runs the gates swaps the
 * sentence in only for a caller admitted both to the object that owns the
 * field and to that withheld field, the two answers the object schema keeps a
 * `_withheldFields` entry by ({@link AnalyticsService.discloseWithheldField});
 * every other caller keeps the typo sentence, which is the answer a field that
 * does not exist gets, so it is not told the field exists.
 */
interface WithheldFieldDisclosure {
  readonly object: string;
  readonly field: string;
  readonly message: string;
}

/** Where a refusal carries its {@link WithheldFieldDisclosure}: a symbol, non-enumerable, so no envelope copy or JSON body serves it. */
const WITHHELD_FIELD_DISCLOSURE = Symbol('withheldFieldDisclosure');

/**
 * The {@link WithheldFieldDisclosure} for `field` of `object`, or `undefined`
 * when no disabled package adds it, when no reading is wired, or when the
 * reading throws (the refusal then keeps its typo sentence and its envelope).
 */
function withheldFieldDisclosure(
  withheld: AnalyticsServiceConfig['getWithheldExtensionFields'],
  subject: string,
  field: string,
  object: string,
): WithheldFieldDisclosure | undefined {
  let packageId: unknown;
  try {
    packageId = withheld?.(object)?.[field]?.packageId;
  } catch {
    return undefined;
  }
  if (typeof packageId !== 'string' || packageId === '') return undefined;
  return {
    object,
    field,
    message:
      `${subject} field '${field}', which package '${packageId}' adds to object '${object}'. ` +
      `That package is disabled, so the field is withheld and cannot be read. ` +
      `Re-enabling package '${packageId}' restores it; nothing that names the field needs an edit.`,
  };
}

/** `err`, carrying `disclosure` for the door to judge (see {@link WithheldFieldDisclosure}). */
function carryWithheldDisclosure<E extends Error>(err: E, disclosure: WithheldFieldDisclosure | undefined): E {
  if (disclosure) Object.defineProperty(err, WITHHELD_FIELD_DISCLOSURE, { value: disclosure, configurable: true, enumerable: false, writable: false });
  return err;
}

/** [#20917] A dotted identifier path: relationship hops, then one column — `NativeSQLStrategy`'s own test. */
const IDENTIFIER_PATH = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)+$/;

/** One request entry that reads a column through a relationship path. */
interface RelationshipMember {
  /** The entry as the request spelled it. */
  readonly member: string;
  readonly param: 'dimensions' | 'timeDimensions' | 'measures' | 'where';
  /** Whether it resolved to a member the cube declares (the dataset compile judged that member's path). */
  readonly declared: boolean;
  /** The dotted column path it reads: `account.name`, `account.owner.name`. */
  readonly column: string;
}

/** How a refusal names each request key's entry. */
const RELATIONSHIP_MEMBER_NOUN: Readonly<Record<RelationshipMember['param'], string>> = {
  dimensions: 'Dimension',
  timeDimensions: 'Time dimension',
  measures: 'Measure',
  where: 'Filter member',
};

/**
 * The member each leaf of a `where` tree binds against, in tree order, read
 * through the lowering both strategies compile with
 * (`normalizeAnalyticsFilterTree` + `collectFilterLeaves`), structure
 * discarded. A `where` that is not an object, or that the lowering refuses,
 * names nothing here: it is refused where it already is. One reader for
 * {@link namedQueryFields}, {@link relationshipMembers} and
 * {@link previewWhereColumns}, so what each of them judges is the same leaf
 * list.
 */
function whereLeafMembers(where: unknown): string[] {
  return whereLeaves(where).map((leaf) => leaf.member);
}

/** {@link whereLeafMembers}, each with the operator the lowering gave its leaf. */
function whereLeaves(where: unknown): ReadonlyArray<{ member: string; operator: string }> {
  if (!where || typeof where !== 'object') return [];
  try {
    return collectFilterLeaves(normalizeAnalyticsFilterTree({ where }, NO_DATETIME_COLUMNS));
  } catch {
    return [];
  }
}

/**
 * The valueless leaf operators: a leaf carrying one asks whether its member has
 * a value and compares it with nothing. The lowering writes every presence
 * spelling as one of these, and writes a comparison's NULL guard as one BESIDE
 * the comparison's own leaf, so a member is compared iff it has another leaf.
 */
const PRESENCE_LEAF_OPERATORS: ReadonlySet<string> = new Set(['set', 'notSet', 'empty', 'notEmpty']);

/** One condition of a `where` AS WRITTEN: `condition` on `key`, inside the nested-relation members `relation` (outermost first). */
interface WrittenCondition {
  readonly relation: readonly string[];
  readonly key: string;
  readonly condition: unknown;
}

/**
 * Every condition a `where` writes, at any depth of `$and` / `$or` / `$not`
 * and inside a nested-relation condition, in tree order.
 *
 * {@link whereLeaves} answers what the compiled predicate BINDS, so it does not
 * carry what a filter names without binding it: the column a `{ $field }`
 * comparand reads, a related object's columns under a nested relation (the
 * engine's to compile), and a key whose empty list folds to a constant. This is
 * the reader for those. Like it, a `where` the lowering refuses names nothing:
 * it is refused where it already is.
 */
function writtenConditions(where: unknown): WrittenCondition[] {
  if (!where || typeof where !== 'object') return [];
  const out: WrittenCondition[] = [];
  const walk = (node: unknown, relation: readonly string[]): void => {
    if (node === null || typeof node !== 'object') return;
    for (const [key, condition] of Object.entries(node)) {
      if (key === '$and' || key === '$or') {
        if (Array.isArray(condition)) for (const arm of condition) walk(arm, relation);
      } else if (key === '$not') {
        walk(condition, relation);
      } else if (!key.startsWith('$')) {
        out.push({ relation, key, condition });
        if (isNestedRelationCondition(condition)) walk(condition, [...relation, key]);
      }
    }
  };
  try {
    normalizeAnalyticsFilterTree({ where }, NO_DATETIME_COLUMNS);
    walk(lowerAnalyticsWhere({ where }), []);
  } catch {
    return [];
  }
  return out;
}

/** The columns the `{ $field }` references anywhere in `comparand` name, one inside another's own keys (`addDays`) included. */
function comparandReferents(comparand: unknown): string[] {
  if (comparand === null || typeof comparand !== 'object') return [];
  const inner = Object.values(comparand).flatMap(comparandReferents);
  return isFieldReference(comparand) ? [comparand.$field, ...inner] : inner;
}

/**
 * Whether a written condition asks only that its field has, or lacks, a value:
 * the shapes the data door accepts on a credential field
 * (`isCredentialPresenceCondition`, `credential-evaluation-guard.ts`).
 */
function isPresenceCondition(condition: unknown): boolean {
  if (condition === null) return true;
  if (typeof condition !== 'object' || Array.isArray(condition)) return false;
  const entries = Object.entries(condition);
  return entries.length > 0 && entries.every(([op, operand]) =>
    ((op === '$null' || op === '$exists' || op === '$empty') && typeof operand === 'boolean')
    || ((op === '$eq' || op === '$ne') && operand === null)
    || (op === '$not' && isPresenceCondition(operand)));
}

/** `fields` of one member, the has-a-value mark on the column it asks about: the relationship fields before it are followed, not asked about. */
function markPresence(fields: readonly NamedField[]): NamedField[] {
  return fields.map((f, i) => (i === fields.length - 1 ? { ...f, presence: true as const } : f));
}

/**
 * [#28555] Every entry of `query` that reads a column through a relationship
 * path, in request order: `dimensions`, `timeDimensions`, then (with
 * `withMeasures`) `measures`, then the `where` leaves. Each is resolved the
 * way the strategies resolve it ({@link declaredMemberEntry}: a dimension in
 * `cube.dimensions`, a time dimension and a filter member in either bag, a
 * measure in `cube.measures` only, with no undeclared fallback), and kept
 * only when the column it resolves to is a dotted identifier path. So
 * `<cube>.region` and `<object>.region`, which resolve to the declared
 * `region`, are not here, and neither is an expression.
 *
 * The `where` leaves are read through the lowering both strategies compile
 * with (`normalizeAnalyticsFilterTree` + `collectFilterLeaves`, as
 * {@link namedQueryFields} reads them), so they include the dataset's own
 * `filter` and a requested measure's `filter`, which `DatasetExecutor` folds
 * into the `where` it hands the service. A `where` that lowering refuses
 * names nothing here; it is refused where it already is.
 */
function relationshipMembers(query: AnalyticsQuery, cube: Cube, withMeasures: boolean): RelationshipMember[] {
  const out: RelationshipMember[] = [];
  const read = (member: unknown, param: RelationshipMember['param'], kind: 'dimension' | 'measure' | 'any') => {
    if (typeof member !== 'string' || member === '') return;
    const entry = declaredMemberEntry(cube, member, kind);
    if (!entry && kind === 'measure') return;
    const sql = entry ? entry.sql : member;
    if (typeof sql !== 'string' || !IDENTIFIER_PATH.test(sql.trim())) return;
    out.push({ member, param, declared: !!entry, column: sql.trim() });
  };
  for (const member of query.dimensions ?? []) read(member, 'dimensions', 'dimension');
  for (const td of query.timeDimensions ?? []) read(td?.dimension, 'timeDimensions', 'any');
  if (withMeasures) for (const member of query.measures ?? []) read(member, 'measures', 'measure');
  for (const member of whereLeafMembers((query as { where?: unknown }).where)) read(member, 'where', 'any');
  return out;
}

/**
 * [#38253] A relationship member's first hop that names no field of the object
 * it leaves: the member, its resolved hops, the index of that hop, and the
 * field names the probe answered for the object the hop leaves.
 */
interface UndeclaredRelationshipHop {
  readonly member: string;
  readonly param: RelationshipMember['param'];
  readonly column: string;
  readonly hops: readonly ResolvedHop[];
  readonly index: number;
  readonly fieldNames: readonly string[];
}

/**
 * [#38253] `objects` without the names the hop resolver synthesized past a hop
 * that names no field: from that hop on, each hop's object is its alias
 * (`account__a`, `account__a__b`), which is no object. An object the cube
 * declares, or one a hop before such a hop reaches, is kept, so the object a
 * refusal names is still admitted first. Read only on the path that refuses
 * the hop: what it drops is never scanned.
 */
function objectsBeforeUndeclaredHops(
  objects: ReadonlySet<string>,
  found: readonly UndeclaredRelationshipHop[],
  cubeObjects: ReadonlySet<string>,
): Set<string> {
  const reached = new Set<string>(cubeObjects);
  const synthesized = new Set<string>();
  for (const { hops, index } of found) {
    for (const hop of hops.slice(0, index)) reached.add(hop.object);
    for (const hop of hops.slice(index)) synthesized.add(hop.object);
  }
  return new Set([...objects].filter((object) => reached.has(object) || !synthesized.has(object)));
}

/**
 * [#21177] Whether `sql` is a plain COLUMN REFERENCE the admission can attribute
 * to a field — a bare identifier (`amount`), a relationship path ending in one
 * (`account.region`), or `'*'` (the count wildcard, which reads no field value).
 * The same grammar the field gate resolves with ({@link fieldsOfColumnSql}) and
 * `@objectstack/spec`'s `CUBE_MEMBER_SQL` (the authored-cube contract since
 * #20943). Anything else — whitespace, an operator, a paren, a quote, a subquery
 * — is an expression this layer cannot attribute, so `NativeSQLStrategy` would
 * compile it into its statement as written.
 */
function isColumnReferenceSql(sql: string): boolean {
  const path = sql.trim();
  return path === '*' || BARE_IDENTIFIER.test(path) || IDENTIFIER_PATH.test(path);
}

/**
 * [#20917] The fields a member's column `sql` reads, each on the object that
 * declares it.
 *
 * - A bare identifier is a column of the base object.
 * - A dotted identifier path is a relationship path: every segment but the
 *   last is a relationship field on the object before it, the last is the
 *   column. [#20986] Each hop's object is the one `hop-object.ts` resolves —
 *   the cube's join at that path, else the relationship field's declared
 *   `reference`, else the alias itself — which both strategies read there
 *   through the same resolver. The relationship fields are named too: a
 *   hidden relationship field discloses which record each row points to, and
 *   the engine judges a path's first segment on the local object for the same
 *   reason.
 * - `'*'` reads no field value — the row wildcard a `count` uses — so it
 *   names nothing (`[]`).
 * - [#20965] Anything else is not a column reference: `null`. It names no
 *   field this gate can judge, so the caller refuses the member
 *   (`NamedExpression`, `field-read-admission.ts`) — ⛔ never an empty list,
 *   which would pass it. The parse refuses such a `sql` (#20943), but the
 *   registry never parses, so a cube built before that, or never put through
 *   it, still reaches here.
 */
function fieldsOfColumnSql(
  cube: Cube,
  baseObject: string,
  sql: string,
  role: FieldReadRole,
  referenceOf: HopReference | undefined,
): NamedField[] | null {
  const path = sql.trim();
  if (path === '*') return [];
  if (BARE_IDENTIFIER.test(path)) return [{ object: baseObject, field: path, role }];
  if (!IDENTIFIER_PATH.test(path)) return null;
  const segments = path.split('.');
  const hops = resolvePathHops(cube, baseObject, segments.slice(0, -1), referenceOf);
  const out: NamedField[] = hops.map((hop) => ({ object: hop.from, field: hop.field, role }));
  out.push({ object: hops[hops.length - 1].object, field: segments[segments.length - 1], role });
  return out;
}

/**
 * [#20917] Every field a query reads, for the field-level read gate — the
 * members the caller named and the compiled dataset's own filters, each
 * resolved the way the strategies resolve it ({@link declaredMemberEntry}),
 * base-object fields first.
 *
 * | position | resolved as | role |
 * |:--|:--|:--|
 * | `dimensions` | dimension | aggregate |
 * | `timeDimensions` | any | aggregate when bucketed, else predicate (a window) |
 * | `measures` | measure (the field it aggregates) | aggregate |
 * | a duration measure, in `measures` or `order` (#25778) | its `from` and `to` columns | aggregate / predicate |
 * | `where` leaves | any | predicate |
 * | a `{ $field }` comparand in any filter here | the column it names | predicate |
 * | a requested measure's own filter | any | predicate |
 * | the dataset's own filter | any | predicate |
 * | `order` keys | any | predicate |
 *
 * An undeclared member is read as the column the strategies read for it: the
 * member itself, a dotted one as a relationship path. A measure has no such
 * fallback. The `where` members are read through the SAME lowering the
 * strategies compile with (`normalizeAnalyticsFilterTree` +
 * `collectFilterLeaves`), so the field the gate judges is the column that
 * reaches the statement; a filter that lowering refuses is refused by the
 * strategy, and names nothing here. A host read scope is deliberately absent:
 * it is policy, and the engine's own field guard never judges policy
 * predicates — they may name fields the caller cannot read.
 *
 * [#20965] A member that resolves to neither a field nor `'*'` — a declared
 * member whose `sql` is not a column reference (or is not a string), an
 * undeclared one whose own spelling is not — is read as a `NamedExpression`
 * on the base object, which the field gate refuses. `NativeSQLStrategy` emits
 * such a `sql` into its statement as written, so passing it would let the
 * statement read fields no verdict was reached for.
 *
 * A cube whose `sql` is not a bare object name names no attributable field.
 *
 * [#20986] `referenceOf` answers a relationship field's declared target: the
 * service's own, the same one it hands the strategies.
 */
function namedQueryFields(
  query: AnalyticsQuery,
  cube: Cube,
  datasetScope: DatasetScope | undefined,
  referenceOf: HopReference | undefined,
): NamedRead[] {
  const baseObject = typeof cube.sql === 'string' ? cube.sql.trim() : '';
  if (!baseObject || !BARE_IDENTIFIER.test(baseObject)) return [];
  const out: NamedRead[] = [];
  const name = (member: string, kind: 'dimension' | 'measure' | 'any', role: FieldReadRole, presence = false) => {
    if (typeof member !== 'string' || member === '') return;
    const entry = declaredMemberEntry(cube, member, kind);
    // An undeclared measure reads nothing: both strategies refuse a measure the
    // cube does not carry.
    if (!entry && kind === 'measure') return;
    const sql = entry ? entry.sql : member;
    const fields = typeof sql === 'string' ? fieldsOfColumnSql(cube, baseObject, sql, role, referenceOf) : null;
    if (fields) out.push(...(presence ? markPresence(fields) : fields));
    // [#21156] `declared` records WHICH text is the expression: the author's
    // declared `sql` (`entry` present) or the member the caller named itself
    // (`entry` absent). The caller-supplied kind is refused in every tier.
    else out.push({ object: baseObject, member, expression: true, declared: !!entry });
  };
  // [#25778] A dataset duration measure is absent from the cube (fail-closed,
  // `DatasetScope.measureDurations`), so `name` would read nothing for it. It
  // reads its two columns, and is judged on both. Resolved FIRST, as the mint,
  // `assertCallerMembersResolvable` and `NativeSQLStrategy` resolve it: a
  // dimension may share the measure's name, and that dimension's column is not
  // what the measure aggregates.
  const durationColumns = (member: string, role: FieldReadRole): boolean => {
    const duration = durationMeasureIn(datasetScope?.measureDurations, member, cube.name);
    if (!duration) return false;
    for (const column of [duration.from, duration.to]) {
      const fields = fieldsOfColumnSql(cube, baseObject, column, role, referenceOf);
      if (fields) out.push(...fields);
      else out.push({ object: baseObject, member, expression: true, declared: true });
    }
    return true;
  };
  for (const member of query.dimensions ?? []) name(member, 'dimension', 'aggregate');
  for (const td of query.timeDimensions ?? []) name(td.dimension, 'any', td.granularity ? 'aggregate' : 'predicate');
  for (const member of query.measures ?? []) if (!durationColumns(member, 'aggregate')) name(member, 'measure', 'aggregate');
  const nameFilter = (where: unknown) => {
    for (const { member, operator } of whereLeaves(where)) {
      // A nested relation's key is a field of the queried object, never a cube
      // member: the engine is handed it as written (`relationCondition`).
      const relationField = operator === 'relation'
        ? fieldsOfColumnSql(cube, baseObject, member, 'predicate', referenceOf)
        : null;
      if (relationField) out.push(...relationField);
      else name(member, 'any', 'predicate', PRESENCE_LEAF_OPERATORS.has(operator));
    }
    // A `{ $field }` comparand reads a COLUMN of the queried object, never a
    // cube member, so it is resolved as one; every evaluator reads it so. One
    // that is no column path is refused by every evaluator of the comparison.
    for (const { relation, condition } of writtenConditions(where)) {
      if (relation.length > 0 || isNestedRelationCondition(condition)) continue;
      for (const referent of comparandReferents(condition)) {
        out.push(...(fieldsOfColumnSql(cube, baseObject, referent, 'predicate', referenceOf) ?? []));
      }
    }
  };
  nameFilter((query as { where?: unknown }).where);
  for (const measure of query.measures ?? []) nameFilter(scopedMeasureFilter(datasetScope, measure, cube.name));
  nameFilter(datasetScope?.filter);
  const order = (query as { order?: unknown }).order;
  if (order && typeof order === 'object' && !Array.isArray(order)) {
    // An order key naming both a duration measure and a declared member is
    // judged as both.
    for (const key of Object.keys(order)) {
      if (!durationColumns(key, 'predicate') || declaredMemberEntry(cube, key, 'any')) name(key, 'any', 'predicate');
    }
  }
  return [...out.filter((f) => f.object === baseObject), ...out.filter((f) => f.object !== baseObject)];
}

/**
 * The object a reference field declares as its target, read as the engine reads
 * it (`relationConditionSites`): every reference type (`referenceTargetOf`, the
 * spec's one arbiter, which also answers a `user` field), off the declaration
 * `provider` holds. `undefined` for a field that is no reference or declares no
 * readable target; a field's NAME is never an answer, whatever object shares it.
 */
function declaredReferenceTarget(provider: ObjectDeclarationProvider): HopReference {
  return (object, field) => {
    try {
      return referenceTargetOf((provider(object)?.fields as Record<string, unknown> | undefined)?.[field]);
    } catch {
      return undefined;
    }
  };
}

/**
 * The fields the filters of a query name as written and {@link namedQueryFields}
 * does not judge as such: every written key (one whose empty list folds to a
 * constant binds nothing), and the related object's columns, keys and
 * `{ $field }` referents alike, inside a nested-relation condition.
 *
 * Read by the withheld-field refusal and, for the objects alone, by
 * {@link AnalyticsService.assertRelationTargetsAdmitted}. It is kept out of the
 * field-level admission on purpose: the engine reads a nested relation's object
 * as the caller and judges the caller's field grants on it there (#20887).
 *
 * A nested relation is the engine's to evaluate, so the object each one reaches
 * is the one the engine reaches: `targetOf`, the target the field declares
 * ({@link declaredReferenceTarget}). A field that declares none reaches
 * nothing, and the fields under it are named on no object; the engine refuses
 * the condition. `referenceOf` stays the resolver of a dotted filter member,
 * which the strategies join.
 */
function writtenFilterFields(
  query: AnalyticsQuery,
  cube: Cube,
  datasetScope: DatasetScope | undefined,
  referenceOf: HopReference | undefined,
  targetOf: HopReference,
): NamedField[] {
  const baseObject = typeof cube.sql === 'string' ? cube.sql.trim() : '';
  if (!baseObject || !BARE_IDENTIFIER.test(baseObject)) return [];
  const related = (path: readonly string[]): NamedField[] => {
    const fields: NamedField[] = [];
    let object: string | undefined = baseObject;
    for (const field of path) {
      if (object === undefined) return fields;
      fields.push({ object, field, role: 'predicate' });
      object = targetOf(object, field);
    }
    return fields;
  };
  const columnOf = (member: string): string => {
    const entry = declaredMemberEntry(cube, member, 'any');
    return typeof entry?.sql === 'string' ? entry.sql.trim() : member;
  };
  const filters = [
    (query as { where?: unknown }).where,
    ...(query.measures ?? []).map((measure) => scopedMeasureFilter(datasetScope, measure, cube.name)),
    datasetScope?.filter,
  ];
  const out: NamedField[] = [];
  for (const { relation, key, condition } of filters.flatMap(writtenConditions)) {
    if (relation.length === 0 && !isNestedRelationCondition(condition)) {
      const fields = fieldsOfColumnSql(cube, baseObject, columnOf(key), 'predicate', referenceOf) ?? [];
      out.push(...(isPresenceCondition(condition) ? markPresence(fields) : fields));
      continue;
    }
    // The key of a nested relation reaches the engine as written, so its head
    // is a field of the queried object, never a cube member.
    const depth = relation.length + key.split('.').length;
    const fields = related([...relation, ...key.split('.')]);
    out.push(...(fields.length === depth && isPresenceCondition(condition) ? markPresence(fields) : fields));
    if (isNestedRelationCondition(condition)) continue;
    for (const referent of comparandReferents(condition)) out.push(...related([...relation, ...referent.split('.')]));
  }
  return out;
}

/**
 * `analytics_cube.dimensions.granularities` on the query doors: bucket every
 * GROUPED time dimension that names no granularity at the default its cube
 * dimension declares ({@link declaredDefaultGranularity} — a single-entry
 * list).
 *
 * The compiled-dataset path has always done this, one layer up:
 * `DatasetExecutor.buildQuery` fills the same default into the query it hands
 * `query()`, and until this ran on the query doors that was the ONLY place the
 * key was read. A cube registered through `AnalyticsServiceConfig.cubes` —
 * the authoring door — never becomes a `CompiledDataset`, so its declared
 * `granularities` reached no reader: a query grouping by the dimension got one
 * group per distinct timestamp, the #3588 shape. Run here, the one rule covers
 * every cube that answers the name, whoever produced it; on the dataset path
 * it finds the default already filled and changes nothing.
 *
 * The same scoping `buildQuery` applies, and for the same reason (#5688):
 *
 * - a `timeDimensions` entry that names no granularity is filled only when its
 *   dimension is also GROUPED (listed in `dimensions`) — an entry carrying
 *   only a `dateRange` is a window, a filter, and must stay one;
 * - a grouped time dimension with no `timeDimensions` entry at all gets one,
 *   spelled as the `dimensions` entry spells it, because the strategies key a
 *   bucket by that spelling;
 * - a stated `granularity` is never overridden, and one outside the declared
 *   list is not refused (the dataset path compares against no list either).
 *
 * Returns `query` itself when nothing applies, so a query with nothing to
 * default reaches the strategies byte-identical to before.
 */
function withDeclaredGranularityDefaults(query: AnalyticsQuery, cube: Cube | undefined): AnalyticsQuery {
  if (!cube || !query.dimensions?.length) return query;
  const defaultOf = (member: string): DateGranularityValue | undefined => {
    const entry = declaredMemberEntry(cube, member, 'dimension');
    return entry ? declaredDefaultGranularity(cube.dimensions[entry.key]) : undefined;
  };
  const grouped = new Set(query.dimensions);
  let filled = false;
  const timeDimensions = (query.timeDimensions ?? []).map((t) => {
    if (t.granularity || !grouped.has(t.dimension)) return t;
    const granularity = defaultOf(t.dimension);
    if (!granularity) return t;
    filled = true;
    return { ...t, granularity };
  });
  const named = new Set(timeDimensions.map((t) => t.dimension));
  for (const member of query.dimensions) {
    if (named.has(member)) continue;
    const granularity = defaultOf(member);
    if (!granularity) continue;
    filled = true;
    named.add(member);
    timeDimensions.push({ dimension: member, granularity });
  }
  return filled ? { ...query, timeDimensions } : query;
}

/**
 * `analytics_cube.measures.format` on the query doors: describe each MEASURE
 * column of a result with the display `format` its cube measure declares.
 *
 * `fields[].format` is the presentation surface a client formats amounts from
 * (`AnalyticsResult`), column by column; `GET /analytics/meta` publishes the
 * same declared value per measure (`getMeta`), with no column to attach it to.
 * The compiled-dataset path fills it from the dataset's own measure
 * (`enrichResultColumns`), and the dataset compiler copies that same value onto
 * the cube it mints — so for a compiled dataset the value read here is the one
 * already there. A cube registered through `AnalyticsServiceConfig.cubes` has
 * no dataset: until this ran, its authored `format` reached no reader and
 * `POST /analytics/query` described the column with `name` and `type` only.
 *
 * Only columns the request named under `measures` are described (the
 * strategies name a measure column by the request's own spelling), resolved
 * through the measures bag alone. A value a column already carries is never
 * replaced — this describes, it does not correct. Copy-on-write: the strategy,
 * or the delegated fallback service, owns the object it returned.
 */
function withDeclaredMeasureFormats(
  result: AnalyticsResult,
  query: AnalyticsQuery,
  cube: Cube | undefined,
): AnalyticsResult {
  if (!cube || !result?.fields?.length || !query.measures?.length) return result;
  const requested = new Set(query.measures);
  let fields: AnalyticsResult['fields'] | undefined;
  result.fields.forEach((f, i) => {
    if (f.format != null || !requested.has(f.name)) return;
    const entry = declaredMemberEntry(cube, f.name, 'measure');
    const format = entry ? cube.measures[entry.key]?.format : undefined;
    if (typeof format !== 'string' || format === '') return;
    fields ??= [...result.fields];
    fields[i] = { ...f, format };
  });
  return fields ? { ...result, fields } : result;
}

/**
 * [#21044] The cube measure a `measures` entry resolves to — through
 * {@link declaredMemberEntry}, the resolver {@link withDeclaredMeasureFormats}
 * reads — and the COLUMN it aggregates, located on the object that declares
 * it; `null` when its `sql` is not a column reference (`'*'`, an expression).
 * `undefined` when the entry resolves to no declared measure.
 *
 * - A bare identifier is a column of `baseObject`.
 * - [#21129] A relationship path (`account.name`) is its last segment, on the
 *   object the path's last hop reaches: {@link columnObjectOf}, the one hop
 *   resolver (`hop-object.ts`) — the cube's join, else the relationship
 *   field's declared target through `referenceOf`, else the alias — which is
 *   the object both strategies join and read for that path. ⛔ No second walk.
 */
function declaredMeasureColumn(
  cube: Cube,
  member: string,
  baseObject: string,
  referenceOf: HopReference | undefined,
): { type: unknown; column: MeasureColumn | null } | undefined {
  const entry = declaredMemberEntry(cube, member, 'measure');
  const measure = entry ? cube.measures[entry.key] : undefined;
  if (!measure) return undefined;
  const sql = typeof measure.sql === 'string' ? measure.sql.trim() : '';
  if (BARE_IDENTIFIER.test(sql)) return { type: measure.type, column: { object: baseObject, column: sql, path: sql } };
  if (!IDENTIFIER_PATH.test(sql)) return { type: measure.type, column: null };
  return {
    type: measure.type,
    column: {
      object: columnObjectOf(cube, baseObject, sql, referenceOf),
      column: sql.slice(sql.lastIndexOf('.') + 1),
      path: sql,
    },
  };
}

/** The `AggregationFunction` vocabulary — the aggregates `measureResultType` speaks about. */
const AGGREGATION_FUNCTIONS: ReadonlySet<string> = new Set(AggregationFunction.options);

/**
 * [#21044] Describe each measure column's `type` by the dataset door's one
 * rule, {@link measureResultType} — at the seam every strategy's result leaves
 * the cube door through, beside {@link withDeclaredMeasureFormats}.
 *
 * Every producer of `fields[]` mints `{ type: 'number' }` for a measure
 * (`buildFieldMeta`, both strategies). The dataset door corrects that in its
 * ADR-0021 enrichment (`enrichResultColumns`); the cube door described a
 * `min` / `max` over a temporal column as a number, in the same response that
 * carried the instant. ⛔ No copy of the rule: this asks it with the cube
 * measure's aggregate and the declared type of the column it reads, and writes
 * only what it answers. It answers `undefined` for every pair it has
 * nothing to say about — the numeric and boolean classes, the count / sum / avg
 * rows, a type outside the six aggregates (which both strategies refuse) — and
 * for every pair the aggregate × field-type table refuses, which the cube door
 * has refused before any strategy ran
 * ({@link assertCubeMeasureFieldTypesAccepted}). [#21129] The column is
 * {@link declaredMeasureColumn}'s, the door's own: a relationship-path column
 * is described by the declaration on the object its last hop reaches, as a
 * base-object column is by the base object's.
 *
 * Copy-on-write, like the format pass: the strategy owns the object it
 * returned.
 */
function withMeasureResultTypes(
  result: AnalyticsResult,
  query: AnalyticsQuery,
  cube: Cube | undefined,
  declaredTypeOf: ((object: string, field: string) => string | undefined) | undefined,
  referenceOf: HopReference | undefined,
): AnalyticsResult {
  if (!declaredTypeOf || !cube || !result?.fields?.length || !query.measures?.length) return result;
  const object = typeof cube.sql === 'string' ? cube.sql.trim() : '';
  if (!object || !BARE_IDENTIFIER.test(object)) return result;
  const requested = new Set(query.measures);
  let fields: AnalyticsResult['fields'] | undefined;
  result.fields.forEach((f, i) => {
    if (!requested.has(f.name)) return;
    const measure = declaredMeasureColumn(cube, f.name, object, referenceOf);
    if (!measure?.column || typeof measure.type !== 'string' || !AGGREGATION_FUNCTIONS.has(measure.type)) return;
    const type = measureResultType(
      measure.type as AggregationFunction,
      declaredTypeOf(measure.column.object, measure.column.column),
    );
    if (type === undefined || f.type === type) return;
    fields ??= [...result.fields];
    fields[i] = { ...f, type };
  });
  return fields ? { ...result, fields } : result;
}

/**
 * Configuration for AnalyticsService.
 */
export interface AnalyticsServiceConfig {
  /** Pre-defined cube definitions (from manifest). */
  cubes?: Cube[];
  /** Logger instance. */
  logger?: Logger;
  /**
   * Probe driver capabilities for the object that backs a cube.
   * The service calls this function to decide which strategy can handle a query.
   */
  queryCapabilities?: (cubeName: string) => AnalyticsDriverCapabilities;
  /**
   * Execute raw SQL on the driver for a given object.
   * Required for NativeSQLStrategy.
   */
  executeRawSql?: (objectName: string, sql: string, params: unknown[]) => Promise<Record<string, unknown>[]>;
  /**
   * Execute an ObjectQL aggregate query.
   * Required for ObjectQLStrategy.
   */
  executeAggregate?: (objectName: string, options: {
    groupBy?: string[];
    /**
     * The local mirror of `StrategyContext.executeAggregate`'s aggregation
     * entries (`packages/spec/src/contracts/analytics-service.ts`), kept in
     * lockstep with it member by member. The two that lockstep is load-bearing
     * for:
     *
     * - `filter` (#10576, the #10413 phase-2 contract field) — a bridge that
     *   reconstructs the aggregation entries (as `AnalyticsServicePlugin`'s
     *   auto-bridge does, to rename `method` → the engine's `function`) MUST
     *   forward this field or a measure-scoped filter `ObjectQLStrategy`
     *   lowers never reaches storage.
     * - `method` is the spec's OWN six-value `AggregationFunction`, not
     *   `string`: #12776 narrowed the contract, commit aa16721b6 brought this mirror
     *   back into line. Widening it here again would not be a local matter —
     *   a bridge author types their handler against THIS declaration, so what
     *   they would get is a vocabulary the contract no longer has.
     */
    aggregations?: Array<{ field: string; method: AggregationFunction; alias: string; filter?: Record<string, unknown> }>;
    filter?: Record<string, unknown>;
    /** Reference timezone (IANA) for date bucketing — ADR-0053 Phase 2. */
    timezone?: string;
    /**
     * ADR-0021 D-C (#3602) — the request's ExecutionContext. Bridges MUST
     * forward it to `engine.aggregate` so engine-side RLS applies; see
     * `StrategyContext.executeAggregate` for why this is a second belt rather
     * than a replacement for `getReadScope`.
     */
    context?: ExecutionContext;
  }) => Promise<Record<string, unknown>[]>;
  /**
   * Fallback IAnalyticsService (e.g. MemoryAnalyticsService).
   * Used by InMemoryStrategy.
   */
  fallbackService?: IAnalyticsService;
  /**
   * Custom strategies to add/replace the defaults.
   * They are merged with the built-in strategies and sorted by priority.
   */
  strategies?: AnalyticsStrategy[];
  /**
   * ADR-0021 D-C — context-aware per-object read scope (tenant + RLS). Supplied
   * by the runtime that owns the sharing middleware; receives the current
   * request's ExecutionContext and returns the RLS `FilterCondition` for the
   * object (exactly what `RLSCompiler` emits). The service binds the active
   * context per query and the strategy compiles the filter into alias-qualified
   * SQL injected into every base and joined table.
   *
   * MAY be async: the production bridge resolves RLS from the `security`
   * service's `getReadFilter`, which can hit the database. The service
   * pre-resolves the scope for every base + joined object of a query (before
   * the synchronous SQL builder runs), so a sync return still works unchanged.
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
   * The OBJECT-LEVEL read admission — "may this caller read this object AT
   * ALL", asked once at the door for the base object and every joined object,
   * BEFORE a strategy is selected.
   *
   * The sibling of {@link AnalyticsServiceConfig.getReadScope} and NOT a
   * substitute for it: the scope answers WHICH ROWS and answers `undefined`
   * for a caller with no grant at all, so a door holding only the scope cannot
   * tell "unrestricted" from "not permitted". The plugin auto-bridges this to
   * the `security` service's `canReadObject` (falling back to `explain`, whose
   * `allowed` is the same bottom line), so the verdict is the one the engine
   * middleware reaches on `GET /data/<object>` — the two doors agree by
   * construction rather than by maintenance.
   *
   * MAY be async. `false` refuses the query with `PERMISSION_DENIED` / 403; a
   * THROW also refuses (fail-closed), answered `SERVICE_UNAVAILABLE` / 503
   * because no verdict was reached. When the hook is absent entirely no
   * object-level gate applies — a host that constructs the service without
   * one. That is not a deployment with no security service: the plugin always
   * wires this hook, and on the in-repo kernels its bridge REFUSES
   * (`SERVICE_UNAVAILABLE` / 503) when no `security` service was ever
   * registered, because the lookup throws (`plugin.ts`).
   */
  admitObjectRead?: ObjectReadAdmissionProvider;
  /**
   * [#20917] The FIELD-LEVEL read admission — which fields of an object the
   * caller may read. Asked at the door, right after the object-level gate and
   * before a strategy is selected, for every object a query names a field of:
   * every member the query names — dimensions, measures, time dimensions,
   * `where` members, order keys, joined members, and the compiled dataset's own
   * and its requested measures' filters — is resolved to the field it reads
   * and refused `PERMISSION_DENIED` / 403, in the engine's words, when that
   * field is not readable. A host read scope ({@link getReadScope}) is not
   * judged: a policy predicate may name fields the caller cannot read, as the
   * engine's own field guard allows. See `field-read-admission.ts`.
   *
   * The plugin auto-bridges this to the `security` service's
   * `getReadableFields`, so the answer is the one the engine middleware
   * enforces with. MAY be async. `undefined` for an object is "no answer" and
   * judges none of its fields; a THROW refuses the query (fail-closed). When
   * the hook is absent entirely no field-level gate applies — a host that
   * constructs the service without one. That is not a deployment with no
   * security service: the plugin always wires this hook, and on the in-repo
   * kernels its bridge THROWS when no `security` service was ever registered,
   * so the query is refused (`plugin.ts`).
   */
  getReadableFields?: ReadableFieldsProvider;
  /**
   * [#20935] The QUERY-side half of the same field-level gate — which fields of
   * an object the caller may filter, sort, group or aggregate by. Asked beside
   * {@link getReadableFields}, at the same point and for the same objects, and
   * a member is admitted only when BOTH answers carry its field: every member
   * an analytics query names is a query position, and a field the caller is
   * served MASKED is readable but not queryable (as a group key it hands back
   * the unmasked value; as a filter it rebuilds the masked span). Refused
   * `PERMISSION_DENIED` / 403 in the engine's words for the same field.
   *
   * The plugin auto-bridges this to the `security` service's
   * `getQueryableFields`, and when that service predates the method, or
   * answers `undefined`, it fails CLOSED: every field that declares a
   * `maskingRule` is treated as not queryable, whoever the caller is. MAY be
   * async; a THROW refuses
   * the query. A host that wires {@link getReadableFields} and not this judges
   * masked fields by the read projection alone, which admits them — the
   * service says so once, at construction.
   */
  getQueryableFields?: QueryableFieldsProvider;
  /**
   * ADR-0021 D-C — join allowlist per cube (the dataset's declared `include`).
   * Joins outside this set are rejected by the strategy. Compiled datasets
   * (via `queryDataset`/`registerDataset`) supply this automatically; this
   * config hook is a fallback for legacy hand-authored cubes.
   */
  getAllowedRelationships?: (cubeName: string) => Set<string> | undefined;
  /**
   * Coerce a filter comparand to a temporal column's storage form so a
   * relative-date / ISO-string value compares correctly on the active driver.
   * Threaded into the StrategyContext and consulted by `NativeSQLStrategy` when
   * binding filter values. See the contract docs on
   * `StrategyContext.coerceTemporalFilterValue` for the full rationale.
   *
   * # ⭐ The storage reality this package coerces against — ONE statement (#16737)
   *
   * ⛔ This block is the SINGLE place in `service-analytics` that states what a
   * `Field.datetime` column physically holds. Every other site that needs the
   * fact links here instead of restating it — {@link
   * AnalyticsServiceConfig.coerceTemporalFilterColumn} below, the two hook
   * bridges in `plugin.ts`, `NativeSQLStrategy.temporalColumn` /
   * `buildFilterClause`, and `ObjectQLStrategy.dateRangeBounds`. Four of those
   * carried three mutually incompatible accounts of it before this card, which
   * is what #16737 was filed to end.
   *
   * Measured on `origin/main` (`driver-sql`, better-sqlite3), not recalled:
   *
   * - **SQLite `Field.datetime` has ONE storage form: canonical UTC TEXT**,
   *   `YYYY-MM-DDTHH:MM:SS.sssZ` (#3912/#3928). `SqlDriver.storageDatetimeValue`
   *   canonicalises on the WRITE path, so every accepted input shape folds onto
   *   the same stored string — a `Date`, an ISO `…Z`, an ISO with an offset, a
   *   naive wall clock (ADR-0074), an epoch number, an epoch string, a bare
   *   calendar day — and the `NOW()` column default writes the same
   *   `strftime('%Y-%m-%dT%H:%M:%fZ', 'now')` bytes. A value the driver cannot
   *   interpret is preserved verbatim rather than nulled.
   * - **⛔ The INTEGER epoch is a LEGACY form, not a live write path.** It is
   *   what a database written BEFORE the convention still holds. `initObjects`
   *   runs `backfillCanonicalDatetimes` at schema sync to converge such a
   *   database; `SqlDriver.needsLegacyDatetimeRepair` is the ONE predicate for
   *   "might this column still hold a pre-canonical value", and it is the only
   *   thing that makes the column hook below emit anything but the bare column.
   *   Two cases keep it true: a table not yet backfilled, and an EXTERNAL /
   *   unmanaged object (`registerExternalObject` never marks its datetime
   *   columns canonical).
   * - **Postgres and MySQL never enter that question at all**: the DDL gives
   *   them a real temporal type (`timestamptz`, `DATETIME(3)`), so there is one
   *   on-disk shape by construction and nothing to repair.
   *
   * ⇒ The mixed INTEGER/TEXT column #3912 fixed is TRANSITIONAL, not the steady
   * state, and the flat "a SQLite `Field.datetime` IS an INTEGER epoch" (#2034)
   * has been wrong since #3912 landed. Both hooks stay necessary regardless:
   * the comparand still has to be canonicalised (an author writes
   * `'2025-06-18'`, storage holds `'2025-06-18T00:00:00.000Z'`), and the column
   * still has to be repaired on the un-migrated and external tiers.
   */
  coerceTemporalFilterValue?: (objectName: string, fieldName: string, value: unknown) => unknown;
  /**
   * Normalise the COLUMN side of the same comparison to that storage form — the
   * other half of #3912, and the half that is now conditional.
   *
   * The driver answers with the bare column on a converged SQLite column and on
   * every non-SQLite dialect, and with a repair expression only while
   * `needsLegacyDatetimeRepair` holds — see the storage-reality block on
   * {@link AnalyticsServiceConfig.coerceTemporalFilterValue} above, which is
   * where that fact is stated once. Coercing the comparand alone is therefore
   * still not sufficient: on an un-migrated or external table it matches
   * whichever half the writer produced and empties the other.
   * See `StrategyContext.coerceTemporalFilterColumn`.
   */
  coerceTemporalFilterColumn?: (objectName: string, fieldName: string, columnSql: string) => string;
  /**
   * ADR-0062 D6 — report whether an object is federated (external datasource).
   * Threaded into the StrategyContext so `NativeSQLStrategy` declines external
   * objects (which it would otherwise query against the wrong physical table),
   * routing them to the driver-correct ObjectQL aggregate path instead. See
   * `StrategyContext.isExternalObject`.
   */
  isExternalObject?: (objectName: string) => boolean;
  /**
   * [#5033] The datasource `objectName` is bound to, or `undefined` when it
   * rides the default one (or nothing authoritative can answer).
   *
   * It never selects a driver (that is `engine.execute`'s `object` key, which
   * the `plugin.ts` bridge now passes). It exists so that when a dataset's SQL
   * references a table that is NOT on the datasource its base object routed to,
   * the failure can name the actual cause — *table X is not on datasource Y* —
   * instead of the misleading "backing object … is unavailable" that a
   * cross-datasource join used to produce.
   *
   * [#5115] The same probe now also gates COMPILATION: `registerDataset` hands
   * it to `compileDataset`, which rejects a dataset whose join crosses
   * datasources before any query is ever built. Absence keeps the pre-#5115
   * behaviour exactly ("cannot answer, do not block") — the query-time
   * diagnostic above stays as the backstop.
   *
   * [#5288] "Bound to" above is the whole contract, and it took until #5288 for
   * the built-in host to honour it: `plugin.ts` answered with the object's
   * DECLARED `datasource` — step 1 of the five `ObjectQL.getDriver` routes by —
   * so an object placed by a `datasourceMapping` rule, by the ADR-0057 §3.6
   * lifecycle split, or by its package's `defaultDatasource` reported
   * `'default'` and sent the message above to the wrong database. It now asks
   * `ObjectQL.resolveEffectiveDatasource`. A custom host owes the same answer:
   * the datasource an object is BOUND to, `undefined` when nothing binds it.
   */
  getObjectDatasource?: (objectName: string) => string | undefined;
  /**
   * [#3867] Is `name` a registered object in this kernel's schema registry?
   *
   * Consulted by {@link AnalyticsService.ensureCube} on the auto-inference
   * path only. When no Cube is registered under the queried name, the service
   * infers a minimal one whose `sql` IS that name — the intended "metric over
   * an object" path (an `object-metric` KPI widget queries `crm_account`
   * without anyone authoring a Cube). Without this hook that inference accepts
   * ANY string, so an arbitrary physical table name reached the driver: the
   * analytics-side twin of the data-path gap closed in #3770.
   *
   * Optional, and absence means "skip the check" — same tiering as #3770's
   * `assertObjectRegistered`: with no registry to consult the question cannot
   * be answered, and failing closed would break every embedding that runs
   * analytics without a data engine. The production bridge in `plugin.ts`
   * always wires it.
   */
  isRegisteredObject?: (name: string) => boolean;
  /**
   * [#4437] The FIELD NAMES `objectName` declares, or `undefined` when nothing
   * authoritative can answer.
   *
   * Consulted by {@link AnalyticsService.ensureCube} to validate the SOURCE
   * FIELD a measure resolves to BEFORE any SQL is built. `inferMeasure` maps a
   * suffix convention onto a field name (`ghost_sum` → `SUM(ghost)`) and used
   * to accept any spelling, so a typo'd measure reached the driver as a column
   * and came back as an opaque `500 SQLITE_ERROR` — a driver error class on the
   * wire for a caller-shaped mistake (ADR-0112). The DATA route already refuses
   * the same mistake with a `400 INVALID_FIELD` naming the field (#4315/#4254);
   * this hook is what lets the ANALYTICS route give the same answer.
   *
   * [#5520] The same probe now answers for DIMENSIONS too
   * ({@link AnalyticsService.assertDimensionFields}). #4437 gated only the
   * measure half, so the identical typo one key over — `dimensions:
   * ['bogus_dim']` — still reached the driver as a `GROUP BY` column and came
   * back as the same 500. One probe, one answer, both member kinds.
   *
   * [#5669] …and for the `where` members ({@link AnalyticsService.assertWhereFields}),
   * the third and last request key that carries a field name. `where:
   * {bogus_col: 'x'}` compiled straight into `WHERE bogus_col = $1` for exactly
   * as long as #4437 and #5520 had each closed only their own key. One probe now
   * answers for all three.
   *
   * Same tiering as {@link isRegisteredObject}: absence means "skip the check"
   * (registry-less hosts, engine doubles, external datasources whose columns
   * are not mirrored locally). The production bridge in `plugin.ts` wires it
   * from the same schema registry the data path's gate reads, so "which fields
   * exist" has ONE answer across `/data` and `/analytics`.
   */
  getObjectFieldNames?: (objectName: string) => readonly string[] | undefined;
  /**
   * What `objectName` declares — its registered definition's `enable` block
   * and field map — or `undefined` when it declares nothing (not registered).
   *
   * Consulted by the generic-exit gates (`api-exposure-door.ts`): every object
   * a query reads is judged by the spec's one exposure decision
   * (`apiExposureDenialReason`, ADR-0049) for the `aggregate` operation, and a
   * member that reads a field declared `internal: true` is refused in every
   * position — for every caller, administrators included.
   *
   * Access-narrowing, so a throw REFUSES the query (fail-closed). Absence means
   * no gate, reported once at the first query: that is a host constructing
   * this service by hand. The production bridge in `plugin.ts` always wires it,
   * from the same schema registry `/data` reads.
   *
   * [#22663] Also asked when a definition enters the shared registry: a
   * configured cube, or a dataset `registerDataset` compiled, whose base
   * object or declared join is denied is refused there, and `getMeta` never
   * lists it. A throw at registration is no answer, and registers the
   * definition as before; the query face still refuses fail-closed.
   */
  getObjectDeclaration?: ObjectDeclarationProvider;
  /**
   * [#35525] Whether `objectName` belongs to a DISABLED package — the
   * registry's `isObjectPackageDisabled`, the predicate the data route asks
   * before it answers `404 OBJECT_PACKAGE_DISABLED` (`api-exposure-door.ts`,
   * {@link ObjectPackageDisabledProbe}).
   *
   * Asked of every object a query reads (base object, declared joins,
   * relationship hops) on every door, for every caller: such an object is
   * refused with the data route's own `404 OBJECT_PACKAGE_DISABLED`. A lookup
   * dimension's label read of it is withheld (the stored id renders, as the
   * data route's `$expand` withholds it), and `getMeta` leaves out a cube
   * whose base object or declared join it is, as the metadata listing leaves
   * the object out. Absent, or answering `false`, hides nothing — a registry
   * that cannot answer hides nothing on the data route either. The production
   * bridge in `plugin.ts` wires it from the data engine's registry.
   */
  isObjectPackageDisabled?: ObjectPackageDisabledProbe;
  /**
   * The fields a DISABLED package's `extend` contribution adds to
   * `objectName`, each with the package that adds it — the registry's
   * `getWithheldExtensionFields`. A disable withholds those fields from the
   * served object ({@link getObjectFieldNames} no longer lists them) while the
   * datasets, cubes and tiles over them keep naming them on purpose:
   * re-enabling the package serves the field again with no edit.
   *
   * Consulted only once a field gate has already refused a member whose field
   * the served object lacks, to say WHY: the refusal stays `INVALID_FIELD` /
   * 400 (the data door's answer for the same field; `DATASET_INVALID` / 400
   * for a dataset `include` that walks such a relationship field), and, for a
   * caller admitted to the object ({@link admitObjectRead}) and to that field
   * ({@link getMetadataReadableWithheldFields}), its sentence names the
   * disabled package and the re-enable that restores the read instead of
   * calling a real field a typo. Absent, answering no entry
   * for the field, or throwing, the refusal keeps its typo sentence. The
   * production bridge in `plugin.ts` wires it from the data engine's registry.
   */
  getWithheldExtensionFields?: (objectName: string) => Readonly<Record<string, { packageId: string }>> | undefined;
  /**
   * Which of the fields a disabled package withholds from `objectName` may be
   * DISCLOSED to the caller — the security service's
   * `getMetadataReadableWithheldFields`, one of the two answers the
   * object-schema projection keeps a `_withheldFields` entry by. The other is
   * the caller's read admission to the object, which the service asks of
   * {@link admitObjectRead}. The refusal sentence that names the package
   * ({@link getWithheldExtensionFields}) tells its caller the field exists, so
   * it is served only to a caller this answer names the field for AND whom
   * `admitObjectRead` admits to the object that owns it. Fails CLOSED, as that
   * projection does: either member absent, `undefined`, an answer without the
   * field, an object admission that is not `true`, or a throw from either, and
   * the caller gets the typo sentence, the answer a field that does not exist
   * gets. MAY be async. The production bridge in `plugin.ts` wires both from
   * the `security` service.
   */
  getMetadataReadableWithheldFields?: (objectName: string, context?: ExecutionContext) => Promise<readonly string[] | undefined> | readonly string[] | undefined;
  /**
   * ADR-0021 — optional object-graph resolver used when compiling datasets:
   * `(baseObject, relationshipName) => relatedObjectName | undefined`. When
   * provided, `queryDataset` validates that every declared `include` exists.
   *
   * [#20986] It also answers the object a relationship-path hop reads when the
   * cube declares no join for it — an inferred cube's dotted member, an
   * authored member walking a relationship its `joins` does not list — so a
   * lookup named differently from its target is admitted, scoped, joined and
   * read as the target. Absent, or `undefined` for a field, such a hop reads
   * the object named after the relationship (`hop-object.ts`).
   */
  relationshipResolver?: RelationshipResolver;
  /**
   * Resolve the metadata of a dimension's or measure's SOURCE FIELD on the
   * dataset's base object — the one seam through which display semantics that
   * live on the field reach the result columns. `undefined` for an unknown
   * field. Feeds three chains:
   *
   * - Currency: a monetary measure that omits an explicit `currency` falls
   *   back to the field's FIXED currency, then the tenant default
   *   (`ctx.currency`). Non-`currency` fields never get a code.
   *   [#20091] `defaultCurrency` here means the field's fixed currency: answer
   *   `currencyConfig.defaultCurrency` ONLY when `currencyConfig.currencyMode`
   *   is `'fixed'`, and `undefined` otherwise. A `dynamic` field — and a config
   *   naming no mode, `dynamic` by the spec's default — has no field-level
   *   currency; the tenant default applies. `AnalyticsServicePlugin`'s relay
   *   is the reference answer.
   *   [ADR-0144 D2] `currencyField` is the code field of a `record`-mode
   *   amount: answer `currencyConfig.currencyField` ONLY when
   *   `currencyConfig.currencyMode` is `'record'`, and `undefined` otherwise.
   *   Such an amount has one currency per ROW, so its column carries the
   *   `currencyField` pointer instead of a `currency`, and the cube door
   *   refuses an aggregate of it that does not group by that field.
   *   [ADR-0144 D6, #27195] `homeAmountField` is that amount's stored
   *   home-currency field: answer `currencyConfig.homeAmount.field` ONLY
   *   beside a `currencyField`, and `undefined` otherwise. One reader: the
   *   cube door's refusal names it as the consolidated-total remedy.
   * - Percent scale (objectui#3136): a measure over a `percent` field inherits
   *   that field's storage scale via `percentScaleOf`, so a renderer scales by
   *   declared metadata instead of guessing from the value.
   * - Date bucketing: a date vs datetime dimension drills by the right bound.
   *
   * [#20445] `type` and `multiple` are also the field's DECLARED value shape,
   * which the SQL compilers read through `declaredValueShape` to answer the
   * `$empty` operator: what counts as empty is the field's row of the ruled
   * per-type table (`expandEmptyOperator`, `@objectstack/spec/data`), and a
   * multi-capable type (`select`, `lookup`, `user`, …) is list-valued only
   * with `multiple: true`. Answer `multiple` as the field declares it; a host
   * that leaves it out has every multi-capable field read as single-valued.
   *
   * ⚠️ [#17560] `returnType` was a FOURTH member here (#16236), carried for one
   * reader: `measureResultType` translated a `formula` field's declared result
   * type into the measure column's wire word. The director ruling of decision
   * batch #127 (2026-09-13) refused `min` / `max` over `formula` on the
   * compatibility table's own storage ground — a formula is VIRTUAL in SQL
   * storage, no column is emitted, so no aggregate can be lowered to it
   * whatever `returnType` says — and the compile leg now refuses the pair
   * before a query is built. With its one reader retired the key had no
   * consumer left, so it is REMOVED rather than relayed into a seam nothing
   * reads: a declared input nobody consumes is the declared-not-enforced shape
   * Prime Directive #10 refuses. A host that still answers it is simply
   * ignored; ⛔ nothing here reads it.
   */
  sourceFieldMeta?: (
    object: string,
    field: string,
  ) => {
    type?: string;
    multiple?: boolean;
    defaultCurrency?: string;
    currencyField?: string;
    homeAmountField?: string;
    /**
     * The field's declared `currencyConfig.currencyMode` (`'dynamic'`,
     * `'fixed'` or `'record'`), relayed ONLY when the field declares a
     * `currencyConfig`; a declared config with no mode answers `'dynamic'`,
     * the schema's default. One reader: a `summary` is money only by that
     * declaration (`amountCurrencyOf`, `measure-currency-coherence.ts`), and
     * `defaultCurrency` / `currencyField` alone cannot tell a `dynamic`
     * summary from one that declares nothing.
     */
    currencyMode?: string;
    /**
     * [ADR-0158 U7 R1] A `number` field's `unitConfig.unitField`, relayed
     * ONLY under `unitMode: 'record'`: the unit field the cube door's
     * record-unit judgment requires a grouping by (`cube-record-unit-door.ts`).
     */
    unitField?: string;
    max?: number;
    /**
     * The field's decimal places, as `resolveFieldScale`
     * (`@objectstack/spec/data`) answers them; `undefined` when the field
     * states none. One reader: what counts as zero in a sum over it, for a
     * selection that leaves zero rows out (`zero-rows.ts`).
     */
    scale?: number;
  } | undefined;
  /**
   * [#15684] The SQL dialect of the datasource backing `object` — `'sqlite'`,
   * `'postgres'`, `'mysql'`, or `undefined` when the host cannot answer.
   *
   * [#16206] ⭐ Those three names are the WHOLE accepted vocabulary
   * ({@link AcceptedSqlDialect}), declared here rather than left to be
   * discovered: this used to be typed as free `string`, so a host that owned a
   * SQLite datasource and answered the spelling its own stack uses — knex's
   * `'sqlite3'`, or `'better-sqlite3'`, both of which `driver-sql` itself lists
   * in `SQLITE_EMIT_CLIENTS` — was read as `'unknown'` and told nothing. ⛔ The
   * knex aliases are deliberately NOT accepted: a second copy of that driver's
   * table is the drift this repo keeps paying for, and an unrecognised spelling
   * is sometimes deliberate (#11756's `'mariadb'`).
   *
   * ⇒ Two behaviours follow, and they are opposite on purpose:
   *
   * - **A non-empty answer outside the three is DIAGNOSED** — one `warn` naming
   *   the object, the answer and the accepted set, so a wrong answer stops
   *   reading as "no answer". It is emitted once per distinct unrecognised
   *   spelling; the dialect still resolves to `'unknown'`, so nothing about the
   *   query's behaviour changes.
   * - **`undefined` stays silent and legal.** The hook is OPTIONAL; "cannot
   *   answer, do not block" is a supported composition, not a misconfiguration.
   *
   * The three SQL compilers need it for ONE thing: the case-EXACT text family
   * (`$contains` / `$notContains` / `$startsWith` / `$endsWith`, #4706 Q2 = A)
   * has no construct that is case-exact and parses on every dialect. A plain
   * `LIKE` is case-exact on Postgres alone — SQLite folds ASCII case
   * unconditionally, so the query's own `where` AND the RLS read scope
   * admitted rows the predicate excludes there (over-reach, #3948). The
   * per-dialect table lives in `text-match-sql.ts`.
   *
   * Answered by the plugin from the driver that will EXECUTE the statement, so
   * the driver stays the single source of truth for its own dialect. A host
   * that wires nothing keeps the `LIKE` the compilers always emitted —
   * "cannot answer, do not block".
   */
  sqlDialect?: (object: string) => AcceptedSqlDialect | undefined;
  /**
   * [#21441] The date-bucket expression the driver backing `object` groups
   * `field` by at `granularity`, as SQL text in its own dialect, or
   * `undefined` when the host cannot answer. See
   * `DatasetScopedStrategyContext.dateBucketSql` (`strategies/types.ts`).
   *
   * Answered by the plugin from the driver that executes the aggregate. Asked
   * with no zone at a UTC or unset `timezone` (or a name the runtime resolves
   * to `UTC`), and with the resolved area/location name for a zone the engine
   * may push down (#33697, ADR-0053 Phase 2 D2 as amended): the driver answers
   * the zoned expression where it declares `supports.zonedDateBucketing`, and
   * `undefined` where the engine buckets that zone in memory. A zone the
   * runtime resolves to no area/location name is bucketed in memory on every
   * driver, and the echo refuses it without asking (#21630). Where this
   * answers `undefined` or is not wired, the echo refuses the bucket too, on
   * every dialect (#21647): it prints a bucket in no expression but the driver's.
   */
  dateBucketSql?: (object: string, field: string, granularity: string, timezone?: string) => string | undefined;
  /**
   * [#36190] Which class of JSON column `field` on `object` is on THIS
   * deployment, as the driver that stores it answers, or `undefined` when it
   * is not one or the host cannot answer. See
   * `DatasetScopedStrategyContext.jsonColumnFieldClass` (`strategies/types.ts`).
   *
   * Answered by the plugin from the driver that stores the object
   * (`SqlDriver.jsonColumnFieldClass`): the one JSON column the declaration
   * cannot name is a single-value media field inside the ADR-0104 window. The
   * native face and the draft preview refuse a scalar comparison on it in the
   * data door's words. A host that wires nothing keeps the behaviour it had.
   */
  jsonColumnFieldClass?: (object: string, field: string) => JsonColumnFieldClass | undefined;
  /**
   * [#19995, ruling C] The data engine's judge-only `where` admission,
   * `IObjectQLEngine.judgeFilter` (#20157): would the engine admit this
   * `where` on this object, without running it? `undefined` when this host
   * cannot answer.
   *
   * `ObjectQLStrategy` asks it about each object's read scope, alone, before it
   * composes the scope into the `where` it hands `executeAggregate`. A scope the
   * engine refuses is then refused in the withheld `READ_SCOPE_COMPILE_FAILED` /
   * 500 (#5367), instead of coming back as the engine's 400 whose message names
   * the policy's fields and comparands.
   *
   * ⚠️ It must be the judgement of the engine `executeAggregate` executes on. A
   * judge that disagrees with the executor would refuse scopes the executor
   * serves. `AnalyticsServicePlugin` wires it only when it bridges
   * `executeAggregate` itself, and then to the same engine.
   *
   * A host that wires nothing keeps the behaviour it had: this package's own
   * read-scope guards still refuse the shapes they can judge, and the service
   * says once, in its log, that the rest reach the engine unjudged.
   */
  judgeFilter?: ReadScopeFilterJudge;
  /**
   * [#21080] Does the data engine hold a middleware registered FOR
   * `objectName` — `IObjectQLEngine.hasObjectMiddleware` — or `undefined` when
   * this host cannot say?
   *
   * `NativeSQLStrategy` runs no engine operation, so no engine middleware runs
   * on it, the per-object read gates included. It declines a query that reads
   * an object this answers `true` OR `undefined` for, and the engine path
   * serves it with the caller's context. `AnalyticsServicePlugin` wires it from
   * the data engine, answering `undefined` when that engine lacks the member.
   *
   * A host that wires nothing keeps the native path for every object, and is
   * told once, at construction, when it also wires `executeRawSql`.
   */
  hasObjectMiddleware?: (objectName: string) => boolean | undefined;
  /**
   * [ADR-0155 D4, plan step 5] The engine seam's recognition of D4's two
   * classes for a fixed-read leaf a read scope carries: the class, `null` for
   * neither, `undefined` when this host cannot say. See
   * `DatasetScopedStrategyContext.fixedReadLeafClassOf`.
   *
   * `NativeSQLStrategy` compiles the leaf (ADR-0155 Q2 as ruled) only where
   * this answers `null`, and declines the query to the ObjectQL strategy on
   * every other answer, so a host that wires nothing keeps the right rows and
   * loses only the native path for scopes that carry the leaf. A host that
   * holds the engine fills it from `@objectstack/objectql`'s
   * `fixedReadLeafClassOfEngine(engine, leaf) ?? null`.
   */
  fixedReadLeafClassOf?: (leaf: FixedReadLeaf) => FixedReadLeafClassAnswer;
  /**
   * The data engine's aggregate grouped also by related records' attributes,
   * which a SQL driver answers as one `LEFT JOIN … GROUP BY`. See
   * `DatasetScopedStrategyContext.executeRelationGroupAggregate`
   * (`strategies/types.ts`). `AnalyticsServicePlugin` wires it only when it
   * bridges `executeAggregate` itself, to the same engine; a host that wires
   * nothing serves every cross-object dimension by the FK-expand, as before.
   */
  executeRelationGroupAggregate?: DatasetScopedStrategyContext['executeRelationGroupAggregate'];
  /**
   * The data engine's aggregate ordered and cut by the database. See
   * `DatasetScopedStrategyContext.executeOrderCutAggregate`
   * (`strategies/types.ts`). `AnalyticsServicePlugin` wires it only when it
   * bridges `executeAggregate` itself; a host that wires nothing cuts every
   * top-N in memory, as before.
   */
  executeOrderCutAggregate?: DatasetScopedStrategyContext['executeOrderCutAggregate'];
  /** Pre-defined datasets to compile + register at construction (ADR-0021). */
  datasets?: Dataset[];
  /**
   * ADR-0021 — resolve raw dimension values to human display labels. When
   * provided, `queryDataset` post-processes result rows so a `select` dimension
   * shows its option label (not the stored value) and a `lookup`/`master_detail`
   * dimension shows the related record's display name (not the FK id). Injected
   * by the plugin from the `data` engine; omit to keep raw values.
   */
  labelResolver?: DimensionLabelDeps;

  /**
   * ADR-0037 Phase 3 — draft data preview. Resolve the PENDING `seed` draft
   * rows for an object (returns null when the object has no pending seed).
   * When provided and `queryDataset` is called with `previewDrafts`, the
   * selection is evaluated over these rows in memory instead of the engine —
   * the Live Canvas charts real numbers from the drafted sample data, and
   * because publish materializes the SAME seed, the numbers are continuous
   * across the publish boundary. Reads only; never touches physical tables.
   */
  draftRowsResolver?: (
    objectName: string,
    context?: ExecutionContext,
  ) => Promise<Record<string, unknown>[] | null>;

  /**
   * [#8286] Echo the executed statement back to the CALLER in
   * `AnalyticsResult.sql`. **Off unless this host opts in.**
   *
   * The contract has always declared the echo debug-only —
   * `AnalyticsResultResponseSchema.data.sql` (`spec/api/analytics.zod.ts`) is
   * `optional()` and describes itself as "Executed SQL (if debug enabled)" —
   * but no implementation ever read a debug switch, so every `/analytics/query`
   * response carried the statement, on production deployments included. This
   * field is that switch: declared = enforced, restored at the one seam the
   * response leaves through ({@link AnalyticsService.query}).
   *
   * **Default** — `NODE_ENV === 'development'`, and nothing else. In
   * particular an UNSET `NODE_ENV` counts as production and the echo stays
   * off: that is the maintainer's 2026-08-06 ruling for machine-readable
   * environment answers (see `resolveDiscoveryEnvironment` and the note at
   * `runtime/src/http-dispatcher.ts`), and of the two ways to be wrong,
   * disclosing on a production deployment whose operator forgot the variable
   * is the dangerous one. `os start` forces `NODE_ENV='production'` when
   * unset, `os serve` resolves `NODE_ENV || 'production'`, `os doctor` derives
   * the same expression — this switch now reads the absence the same way.
   *
   * **Why not a request field.** There is none, deliberately: a caller-set
   * debug flag would let any tenant re-open the disclosure on demand, which is
   * the shape of the defect rather than a fix for it. The echo is a HOST
   * decision, and the caller-facing surface for "show me the SQL" already
   * exists as the dedicated dry-run route `/api/v1/analytics/sql`
   * (`generateSql`), which this switch does not touch.
   *
   * **Why not the plugin's `debug` (log) option.** Server-side log verbosity
   * and what travels to a caller are different decisions with different blast
   * radii; folding them together means a support engineer raising log level on
   * a live deployment silently reopens the disclosure. Two switches, named for
   * what they open.
   */
  debugSql?: boolean;
}

/**
 * Default capabilities when probing is not configured — assumes in-memory only.
 */
const DEFAULT_CAPABILITIES: AnalyticsDriverCapabilities = {
  nativeSql: false,
  objectqlAggregate: false,
  inMemory: true,
};

/**
 * [#20356] The name-keyed cube reads ONE call resolves against, and the place
 * that call records a cube it mints.
 *
 * A query names its cube (`AnalyticsQuery.cube`), and everything after that
 * resolves the NAME: `ensureCube`'s existence and source-field gates, the
 * object-level admission and the read scopes (`queryObjects`), and every
 * strategy through its context — `getCube`, the join allowlist
 * (`getAllowedRelationships`) and the dataset scope (`getDatasetScope`), the
 * last two read off the COMPILED dataset. A name has one of two meanings:
 *
 * - the SHARED scope — this service's `CubeRegistry` and compiled-dataset
 *   registry, which every caller reads and `getMeta` publishes: the configured
 *   cubes, and the datasets `registerDataset` registered (the constructor's
 *   `datasets`, or an embedder). Configuration writes it; no request does;
 * - a REQUEST scope — one call's own, over the shared scope read-only: the
 *   dataset a `queryDataset` call compiled, under its own name, and whatever
 *   `ensureCube` mints during the call — the cube it infers for a name nothing
 *   configured, or a measure it appends to one that was. Every door runs in
 *   one — `query()` and `generateSql()` too (#20381).
 *
 * A request's dataset is that caller's definition, and a name it shares with a
 * shared cube is harmless only while the two never meet. Registering it made
 * it every caller's: whatever the registry held under the name — an authored
 * cube included — was replaced for every later reader, and the replacement
 * happened before any admission was asked, so a refused request left it
 * behind too. A request scope therefore has no path into the shared one: its
 * `register` writes only to itself, and it is dropped with the call. That holds
 * for an ADMITTED request as well (#20381): a cube inferred for an ad-hoc query
 * serves that query and nothing after it, so what `getMeta` lists never depends
 * on who queried what since boot, and the next request of the same name infers
 * again, through the same gates.
 */
interface CubeScope {
  getCube(name: string): Cube | undefined;
  getCompiledDataset(name: string): CompiledDataset | undefined;
  /** Record a cube this call minted — `ensureCube`'s inference or augmentation. */
  register(cube: Cube): void;
  /**
   * [ADR-0021, ADR-0149 D1] True for one `queryDataset` call's scope: the
   * dataset door answers only the members its dataset declares, so its
   * source-field refusals must not tell the author that an undeclared member is
   * inferred or allowed. Absent on the shared scope and on the ad-hoc doors,
   * which keep their ad-hoc members and their hint.
   */
  readonly datasetDoor?: boolean;
  /** [#42678] Where this call's queries record whether a row restriction kept anything back; absent when nobody asked. */
  readonly rowRestriction?: RowRestrictionRequest;
}

/** The strategy context's three name-keyed reads, answered from one {@link CubeScope}. */
interface CubeReads {
  getCube(name: string): Cube | undefined;
  getAllowedRelationships(cubeName: string): Set<string> | undefined;
  getDatasetScope(cubeName: string): DatasetScope | undefined;
}

/**
 * AnalyticsService — Multi-driver analytics orchestrator.
 *
 * Implements `IAnalyticsService` by delegating to a priority-ordered
 * strategy chain:
 *
 * | Priority | Strategy | Condition |
 * |:---:|:---|:---|
 * | P1 (10) | NativeSQLStrategy | Driver supports raw SQL |
 * | P2 (20) | ObjectQLStrategy | Driver supports aggregate AST |
 * | P3 (30) | (custom / InMemoryStrategy from driver-memory) | Injected by user |
 *
 * When `fallbackService` is configured, an internal delegate strategy
 * is automatically appended at priority 30 as a safety net.
 *
 * The service also owns a `CubeRegistry` for metadata discovery and
 * auto-inference from object schemas.
 */
/**
 * [ADR-0149 D2] What {@link AnalyticsService.admitDatasetCatalogEntry} admits
 * of one dataset for one caller.
 *
 * - `admitted: false` — the dataset is absent for this caller (a gate refused
 *   it, or it is an author defect every caller is refused). `unresolved` says
 *   a gate could not reach a verdict, so the absence is not a fact.
 * - `admitted: true` — the dimension and measure NAMES the caller may be
 *   listed; `withheld` when a member was left out because this caller may not
 *   read a field it reads (ADR-0090 D10: the narrowing is stated);
 *   `unresolved` when a member was left out because its gate could not answer.
 */
export type DatasetCatalogAdmission =
  | { readonly admitted: false; readonly unresolved: boolean }
  | {
      readonly admitted: true;
      readonly dimensions: ReadonlySet<string>;
      readonly measures: ReadonlySet<string>;
      readonly withheld: boolean;
      readonly unresolved: boolean;
    };

/**
 * A refusal that IS a verdict — a declared 4xx (`PERMISSION_DENIED` / 403,
 * `OBJECT_API_DISABLED` / 404, `OBJECT_API_METHOD_NOT_ALLOWED` / 405,
 * `INVALID_FIELD` / 400). A 5xx (the 503 `SERVICE_UNAVAILABLE` a provider
 * that threw answers) or an error with no status reached no verdict.
 */
function isAdmissionVerdict(error: unknown): boolean {
  const status = (error as { status?: unknown } | null | undefined)?.status;
  return typeof status === 'number' && status >= 400 && status < 500;
}

export class AnalyticsService implements IAnalyticsService {
  private readonly strategies: AnalyticsStrategy[];
  /** Context-independent part of the StrategyContext (no per-request scope). */
  private readonly baseCtx: DatasetScopedStrategyContext;
  /** Context-aware read-scope provider (bound to the request's context per call). */
  private readonly readScopeProvider?: AnalyticsServiceConfig['getReadScope'];
  /** Object-level read-admission provider (bound per call to the request context). */
  private readonly readAdmissionProvider?: ObjectReadAdmissionProvider;
  /** [#20917] Field-level read-admission provider (bound per call to the request context). */
  private readonly readableFieldsProvider?: ReadableFieldsProvider;
  /** [#20935] Field-level query-admission provider (bound per call to the request context). */
  private readonly queryableFieldsProvider?: QueryableFieldsProvider;
  /**
   * Compiled datasets by name, as `registerDataset` registered them — feeds the
   * shared scope's join allowlist (D-C) and dataset scope. `queryDataset`
   * never writes here (#20356): its dataset lives in a request scope.
   */
  private readonly datasetRegistry = new Map<string, CompiledDataset>();
  /** [#20356] The registry-backed {@link CubeScope} every caller shares. */
  private readonly sharedScope: CubeScope;
  /** The configured join-allowlist hook for cubes that are not compiled datasets. */
  private readonly configuredAllowedRelationships?: AnalyticsServiceConfig['getAllowedRelationships'];
  /** Optional object-graph resolver used when compiling datasets, and for a hop's declared target (#20986). */
  private readonly relationshipResolver?: RelationshipResolver;
  /**
   * [#20986] Tier 2 of the one hop resolver (`hop-object.ts`): the object a
   * relationship field declares as its target, read through
   * {@link relationshipResolver}. ONE function, read by the door's field gate
   * and admitted and scoped set and handed to both strategies as the context's
   * `relationshipReference`, so every reader resolves a hop with the same
   * answer. A `RelationshipTarget` answers with its `object`: the object
   * is what is admitted and scoped, and it names the table too (an object's
   * name is its table's name).
   */
  private readonly hopReference: HopReference = (object, field) => {
    const target = this.relationshipResolver?.(object, field);
    return typeof target === 'string' ? target : target?.object;
  };
  private readonly sourceFieldMeta?: AnalyticsServiceConfig['sourceFieldMeta'];
  /** [#36190] The storing driver's JSON-column class, read by the draft preview's comparison refusal. */
  private readonly jsonColumnFieldClass?: AnalyticsServiceConfig['jsonColumnFieldClass'];
  /** Optional dimension display-label resolver (select options / lookup names). */
  private readonly labelResolver?: DimensionLabelDeps;
  /** ADR-0037 P3: pending-seed row resolver for draft data preview. */
  private readonly draftRowsResolver?: AnalyticsServiceConfig['draftRowsResolver'];
  /** [#3867] Schema-registry probe gating cube auto-inference. */
  private readonly isRegisteredObject?: AnalyticsServiceConfig['isRegisteredObject'];
  /** [#4437] Field-name probe gating measure source-field resolution. */
  private readonly getObjectFieldNames?: AnalyticsServiceConfig['getObjectFieldNames'];
  /**
   * [#5033] Datasource probe for the missing-source triage — and, since #5115,
   * for the compile-time cross-datasource join gate in `compileDataset`.
   */
  private readonly getObjectDatasource?: AnalyticsServiceConfig['getObjectDatasource'];
  /** ADR-0062 D6 — federated-object probe (strategy routing + #5115's gate). */
  private readonly isExternalObject?: AnalyticsServiceConfig['isExternalObject'];
  /** The generic-exit declaration probe (`api-exposure-door.ts`). */
  private readonly objectDeclarationProvider?: ObjectDeclarationProvider;
  /** [#35525] The registry's disabled-package predicate (`api-exposure-door.ts`). */
  private readonly isObjectPackageDisabled?: ObjectPackageDisabledProbe;
  /** The registry's withheld-extension-field reading, for the field gates' disabled-package sentence. */
  private readonly getWithheldExtensionFields?: AnalyticsServiceConfig['getWithheldExtensionFields'];
  /** The security service's admission of a withheld field's disclosure, for the same sentence. */
  private readonly metadataReadableWithheldFields?: AnalyticsServiceConfig['getMetadataReadableWithheldFields'];
  /** One-shot flag for the no-declaration-probe stand-down warning. */
  private warnedNoObjectDeclaration = false;
  /** What {@link reportDatasetCatalogDefect} already reported: a name, or a name and its reason where a language was named. */
  private readonly reportedCatalogDefects = new Set<string>();
  /** [#3867] One-shot flag for the {@link assertInferableCube} stand-down warning. */
  private warnedNoObjectRegistry = false;
  /** [#19995] One-shot flag for the {@link reportUnjudgedReadScope} warning. */
  private warnedUnjudgedReadScope = false;
  /**
   * [#16206] The out-of-contract `sqlDialect` answers this service has already
   * diagnosed — the dedupe key for {@link diagnoseSqlDialectAnswer}.
   *
   * ⭐ Keyed on the ANSWER, which is the failure's identity: "your hook says a
   * word this contract does not accept" is one defect with one fix, whether it
   * reaches one object or every object. ⛔ Never keyed on anything that grows
   * with traffic — the set's size is bounded by the number of DISTINCT strings
   * the host's own hook can return, a property of the host's code fixed before
   * any query runs, not by how many queries ask.
   */
  private readonly diagnosedDialectAnswers = new Set<string>();
  /**
   * [#8286] Does the executed statement travel back to the caller?
   * See {@link AnalyticsServiceConfig.debugSql} for the switch and its default.
   */
  private readonly debugSql: boolean;
  readonly cubeRegistry: CubeRegistry;
  private readonly logger: Logger;

  constructor(config: AnalyticsServiceConfig = {}) {
    this.logger = config.logger || createLogger({ level: 'info', format: 'pretty' });
    // Fail at construction on a misconfigured read limit (`OS_DATA_*`): a typo
    // is a boot fault naming the variable, never a guard that is silently off.
    resolveQueryReadLimits();
    // [#22663] Every write to the shared registry is admitted by the
    // generic-exit gate's registration face: a cube that reads an object the
    // API does not serve for the aggregate operation can never answer a query,
    // so it is refused rather than published by `getMeta`.
    this.cubeRegistry = new CubeRegistry((cube) => this.assertRegistrable('cube', cube));
    this.sharedScope = {
      getCube: (name) => this.cubeRegistry.get(name),
      getCompiledDataset: (name) => this.datasetRegistry.get(name),
      register: (cube) => this.cubeRegistry.register(cube),
    };

    this.readScopeProvider = config.getReadScope;
    this.readAdmissionProvider = config.admitObjectRead;
    this.readableFieldsProvider = config.getReadableFields;
    this.queryableFieldsProvider = config.getQueryableFields;
    if (this.readableFieldsProvider && !this.queryableFieldsProvider) {
      this.logger.warn(
        '[Analytics] getReadableFields is configured without getQueryableFields: a field a caller is served ' +
          'MASKED is readable, so the field-level gate admits it as a group key, a filter or a sort key, ' +
          'which the data API refuses. Supply getQueryableFields (the security service\'s getQueryableFields).',
      );
    }
    this.configuredAllowedRelationships = config.getAllowedRelationships;
    this.relationshipResolver = config.relationshipResolver;
    this.sourceFieldMeta = config.sourceFieldMeta;
    this.jsonColumnFieldClass = config.jsonColumnFieldClass;
    this.draftRowsResolver = config.draftRowsResolver;
    this.isRegisteredObject = config.isRegisteredObject;
    this.getObjectFieldNames = config.getObjectFieldNames;
    this.getWithheldExtensionFields = config.getWithheldExtensionFields;
    this.metadataReadableWithheldFields = config.getMetadataReadableWithheldFields;
    this.objectDeclarationProvider = config.getObjectDeclaration;
    // [#22661] A label pass reads a SECOND object — the target a reference-class
    // dimension points at — so the configured resolver is taken through the
    // generic-exit gate's label face: a target the spec's exposure decision does
    // not serve is never read, and the stored id renders. Wrapped once, here,
    // so every pass that reads labels inherits it. No declaration probe wired:
    // no gate, as on the query face (which reports that once).
    //
    // [#35525] …and a target of a disabled package is withheld the same way
    // (the stored id renders), as the data route's `$expand` withholds it.
    const declarations = this.objectDeclarationProvider;
    const packageDisabled = config.isObjectPackageDisabled;
    this.isObjectPackageDisabled = packageDisabled;
    this.labelResolver = config.labelResolver && (declarations || packageDisabled)
      ? withServedLabelTargets(
        config.labelResolver,
        (target, operation) => packageDisabled?.(target) !== true
          && (!declarations || servesLabelTarget(target, declarations, this.logger, operation)),
      )
      : config.labelResolver;
    this.getObjectDatasource = config.getObjectDatasource;
    this.isExternalObject = config.isExternalObject;
    // [#8286] Resolved ONCE, at construction, from the host's explicit choice
    // or from `NODE_ENV`. An unset `NODE_ENV` is not development — see the
    // field's doc for the ruling this inherits.
    this.debugSql = config.debugSql ?? (getEnv('NODE_ENV') === 'development');

    // Register pre-defined cubes. After the probes above are assigned, so the
    // registry's admission can ask `getObjectDeclaration`. [#22663] A refused
    // cube takes the same per-definition channel the pre-registered datasets
    // below take: warned with the refusal's own words (the cube, the object,
    // the declaration) and skipped, so one bad definition does not take the
    // boot down and every other cube still registers.
    if (config.cubes) {
      for (const cube of config.cubes) {
        try {
          this.cubeRegistry.register(cube);
        } catch (e) {
          this.logger?.warn?.(`[Analytics] Failed to register cube "${cube?.name}": ${String((e as Error)?.message ?? e)}`);
        }
      }
    }

    // Compile + register pre-defined datasets (ADR-0021).
    if (config.datasets) {
      for (const ds of config.datasets) {
        try {
          this.registerDataset(ds);
        } catch (e) {
          this.logger?.warn?.(`[Analytics] Failed to register dataset "${ds?.name}": ${String((e as Error)?.message ?? e)}`);
        }
      }
    }

    // Build the context-independent strategy context. `getReadScope` is bound
    // per query in `callCtx(context)` so it can resolve the active tenant.
    this.baseCtx = {
      // The shared scope's reads. `callCtx` answers them from the call's own
      // request scope, which reads this one through (#20356, #20381).
      ...this.cubeReads(this.sharedScope),
      queryCapabilities: config.queryCapabilities || (() => DEFAULT_CAPABILITIES),
      executeRawSql: config.executeRawSql,
      executeAggregate: config.executeAggregate,
      fallbackService: config.fallbackService,
      coerceTemporalFilterValue: config.coerceTemporalFilterValue,
      coerceTemporalFilterColumn: config.coerceTemporalFilterColumn,
      isExternalObject: config.isExternalObject,
      // [#20986] A relationship field's declared target — the SAME function
      // the door's field gate and its admitted and scoped set resolve hops
      // with, so a strategy joins, scopes and reads the object the door
      // admitted, never a second resolution of it.
      relationshipReference: this.hopReference,
      // [#14079] The declared field type, read off the same `sourceFieldMeta`
      // hook the display chains use — so the three SQL compilers can give a
      // text operator over a numeric or boolean column the contract's answer
      // at compile time. A host that wired no hook answers `undefined`, and
      // the compilers keep the behaviour they had.
      declaredFieldType: (object: string, field: string) => config.sourceFieldMeta?.(object, field)?.type,
      // [#20445] …and the declared value shape off the same hook, for the
      // `$empty` operator's per-type expansion. No type, no shape: a host that
      // cannot name the type cannot name the row, and the compilers refuse the
      // operator rather than guess one (`empty-operator-sql.ts`).
      declaredValueShape: (object: string, field: string) => {
        const meta = config.sourceFieldMeta?.(object, field);
        if (typeof meta?.type !== 'string' || meta.type === '') return undefined;
        return { type: meta.type, multiple: meta.multiple === true };
      },
      // [#15684] The dialect that will run the compiled statement, so the
      // case-EXACT text family picks a construct that IS case-exact there.
      // Same tiering as the hook above: `undefined` keeps today's `LIKE`.
      //
      // [#16206] This is also the seam where the host's answer ARRIVES, and so
      // the only place that can tell a wrong answer from no answer — the
      // compilers downstream see one `'unknown'` for both. The answer is passed
      // through untouched either way: the diagnostic informs, it does not
      // correct, and it does not accept a wider vocabulary.
      sqlDialect: (object: string) => {
        // ⚠️ Read back as `string`, not as the declared `AcceptedSqlDialect`.
        // The declaration says what the host is ASKED for; this seam exists
        // precisely because a host can answer something else at runtime — a
        // plain JS embedder, or a TS one whose hook is typed `string`.
        const answered: string | undefined = config.sqlDialect?.(object);
        this.diagnoseSqlDialectAnswer(object, answered);
        return answered;
      },
      // [#21441] The executing driver's own bucket expression, for the ObjectQL
      // face's echo; passed through untouched, `undefined` included.
      dateBucketSql: config.dateBucketSql,
      // [#36190] The storing driver's JSON-column class, for the comparison
      // refusal; passed through untouched, `undefined` included.
      jsonColumnFieldClass: config.jsonColumnFieldClass,
      // [#19995, ruling C] The engine's own admission verdict on a read scope,
      // asked by `ObjectQLStrategy` at its engine-bound merges. The host's
      // answer is passed through untouched, `undefined` included. A host that
      // wired no judge at all is told once, here, where that absence arrives.
      judgeFilter: (objectName, where, options) => {
        if (typeof config.judgeFilter !== 'function') {
          this.reportUnjudgedReadScope(objectName);
          return undefined;
        }
        return config.judgeFilter(objectName, where, options);
      },
      // [#21080] The engine's answer to "is a middleware registered for this
      // object?", passed through untouched, `undefined` included:
      // `NativeSQLStrategy` declines on `true` and on `undefined`, so the
      // engine path serves the object and its middlewares run.
      hasObjectMiddleware: config.hasObjectMiddleware,
      // [ADR-0155 D4] The engine seam's recognition of D4's two classes,
      // passed through untouched: `NativeSQLStrategy` compiles a fixed-read
      // leaf only on a `null` answer and declines on every other one.
      fixedReadLeafClassOf: config.fixedReadLeafClassOf,
      // [ADR-0155 D4] This service's half of "logged once per evaluator".
      fixedReadLeafRefusal: fixedReadLeafRefusalSinkOf(this.logger),
      // The engine's relation group join, passed through untouched; absent,
      // `ObjectQLStrategy` serves a cross-object dimension by its FK-expand.
      executeRelationGroupAggregate: config.executeRelationGroupAggregate,
      // The engine's order and cut, passed through untouched; absent,
      // `ObjectQLStrategy` cuts every top-N in memory.
      executeOrderCutAggregate: config.executeOrderCutAggregate,
    };
    // [#21080] …and a host that wires raw SQL without that answer is told so,
    // once: the native path then serves every object, gated ones included.
    if (config.executeRawSql && typeof config.hasObjectMiddleware !== 'function') {
      this.logger.warn(
        '[Analytics] executeRawSql is configured without hasObjectMiddleware, so NativeSQLStrategy cannot ask ' +
          'the data engine which objects carry a middleware registered for them. It serves every object as raw ' +
          'SQL, and per-object engine middlewares (read gates among them) do not run on that path. Supply ' +
          'hasObjectMiddleware from the engine (IObjectQLEngine.hasObjectMiddleware); AnalyticsServicePlugin ' +
          'wires it from the data engine.',
      );
    }

    // Build strategy chain (built-in + custom, sorted by priority)
    // InMemoryStrategy is NOT built-in — it lives in @objectstack/driver-memory
    // and should be passed via config.strategies when needed.
    // When fallbackService is configured, an internal delegate is added at P3.
    const builtIn: AnalyticsStrategy[] = [
      new NativeSQLStrategy(),
      new ObjectQLStrategy(),
    ];

    // Auto-add fallback delegate when fallbackService is provided
    if (config.fallbackService) {
      builtIn.push(new FallbackDelegateStrategy());
    }

    const custom = config.strategies || [];
    this.strategies = [...builtIn, ...custom].sort((a, b) => a.priority - b.priority);

    this.logger.info(
      `[Analytics] Initialized with ${this.cubeRegistry.size} cubes, ` +
      `${this.strategies.length} strategies: ${this.strategies.map(s => s.name).join(' → ')}`,
    );
  }

  /**
   * [#16206] Tell a host that ANSWERED the `sqlDialect` hook out of contract.
   *
   * ## The defect this closes
   *
   * `sqlDialectFor` is tiered "cannot answer, do not block", and that tiering
   * had a cost nobody was paying attention to: a WRONG answer and NO answer
   * were the same answer. A host that owned a SQLite datasource and answered
   * `'sqlite3'` — knex's own canonical spelling, and one `driver-sql` lists in
   * `SQLITE_EMIT_CLIENTS` — was read as `'unknown'`, silently, and the host that
   * tried hardest to help got the residue arm with no way to find out. This is
   * the one line that breaks that identity.
   *
   * ## `warn`, not `error`
   *
   * Functional degradation, by AGENTS.md's one question: after it, the system is
   * VISIBLY smaller — a dialect-specific construct is not enabled — and nothing
   * that claims to be persisted has failed to land. ⛔ Escalating it to `error`
   * would train everyone to skim `error`.
   *
   * ## Why "once" is keyed on the ANSWER, and why that is bounded
   *
   * The key is the failure's identity — the out-of-contract spelling — which is
   * exactly the ruling's own granularity ("a non-empty answer outside them is
   * diagnosed once"). One misspelling reaching a thousand objects is ONE defect
   * with ONE fix; the object is named in the line so the host can find the
   * wiring, but it is not part of the key.
   *
   * ⛔ Nothing in the key grows with traffic. Its cardinality is the number of
   * DISTINCT strings the host's own hook can return — a property of the host's
   * code, fixed before the first query runs. Ten thousand queries over the same
   * misconfiguration print one line; the shipped bridge in `plugin.ts` answers
   * from `SqlDriver.dialectName`, whose return type IS the accept set, so it
   * cannot reach this path at all.
   */
  private diagnoseSqlDialectAnswer(object: string, answered: string | undefined): void {
    // `undefined`, `null` and `''` are legal, silent non-answers — the optional
    // hook stays optional. Only a host that said something is told anything.
    if (!isUnrecognisedSqlDialectAnswer(answered)) return;
    if (this.diagnosedDialectAnswers.has(answered)) return;
    this.diagnosedDialectAnswers.add(answered);
    this.logger.warn(
      `[Analytics] The sqlDialect hook answered "${answered}" for object "${object}", which is not one of ` +
      `the accepted dialect names (${ACCEPTED_SQL_DIALECTS.join(', ')}). The answer is read as "unknown", so the ` +
      `text operators compile the dialect-blind construct instead of this dialect's — same rows a host that wired ` +
      `no hook at all would get. Answer one of the accepted names, or undefined if this host cannot say. ` +
      `Reported once per distinct unrecognised answer.`,
    );
  }

  /**
   * [#19995, ruling C] Tell a host that composed a read scope into an ObjectQL
   * aggregate with no `judgeFilter` wired that the engine did not judge it.
   *
   * That host keeps the behaviour it had, which is the ruling's bar for it: this
   * package's own read-scope guards still refuse, with the policy withheld, the
   * shapes they can judge. The rest reach the engine unjudged, and a refusal
   * there is the engine's 400, whose message names the policy. The line says
   * that once, with the remedy.
   *
   * `warn`, not `error`, by AGENTS.md's one question: every query is answered
   * as it was before this hook existed, and nothing that claims to be persisted
   * fails to land. Once per service instance, on the first scoped merge that
   * goes unjudged: a host that never composes a scope is never told.
   */
  private reportUnjudgedReadScope(objectName: string): void {
    if (this.warnedUnjudgedReadScope) return;
    this.warnedUnjudgedReadScope = true;
    this.logger.warn(
      `[Analytics] The row-level read scope for "${objectName}" was composed into an ObjectQL aggregate without ` +
      `the engine judging it first: this AnalyticsService was configured with no judgeFilter. Scope shapes this ` +
      `package can judge itself are still refused with the policy withheld (READ_SCOPE_COMPILE_FAILED / 500). A scope ` +
      `the engine refuses through a door that reads the object's fields (a text operator on a non-text field, a date ` +
      `comparand the field cannot read, a formula field, a dotted path) comes back as the engine's 400 instead, and ` +
      `that message names the policy's field and comparand. Supply judgeFilter from the engine that executeAggregate ` +
      `runs on (IObjectQLEngine.judgeFilter); AnalyticsServicePlugin wires it when it bridges executeAggregate itself. ` +
      `Reported once.`,
    );
  }

  /**
   * The strategy context's name-keyed reads, answered from `scope` (#20356).
   *
   * - `getCube` — the cube the name means in this call.
   * - `getAllowedRelationships` — a compiled dataset's declared relationships
   *   (D-C join allowlist) win; the configured hook answers only for a cube
   *   that is not a compiled dataset in this scope (legacy hand-authored cubes).
   * - [#10298] `getDatasetScope` — the compiled dataset's definition-level
   *   filter and its per-measure filters, the half of the declaration the Cube
   *   model has no room for. Same source as the allowlist: answered for a cube
   *   that IS a compiled dataset, `undefined` for every other cube. [#25778]
   *   Its duration measures ride the same channel.
   */
  private cubeReads(scope: CubeScope): CubeReads {
    return {
      getCube: (name: string) => scope.getCube(name),
      getAllowedRelationships: (cubeName: string) =>
        scope.getCompiledDataset(cubeName)?.allowedRelationships
        ?? this.configuredAllowedRelationships?.(cubeName),
      getDatasetScope: (cubeName: string) => {
        const compiled = scope.getCompiledDataset(cubeName);
        if (!compiled) return undefined;
        return { filter: compiled.filter, measureFilters: compiled.measureFilters, measureDurations: compiled.durations };
      },
    };
  }

  /**
   * Build a per-call StrategyContext that binds the read-scope provider to the
   * current request's ExecutionContext (ADR-0021 D-C). The strategy then sees a
   * `getReadScope(objectName)` that already knows the active tenant, and cube
   * reads answered from the call's {@link CubeScope} (#20356).
   */
  private async callCtx(
    query: AnalyticsQuery,
    context: ExecutionContext | undefined,
    tokenCtx: FilterTokenResolutionContext,
    scope: CubeScope,
    admitted: ReadonlySet<string>,
  ): Promise<DatasetScopedStrategyContext> {
    const reads = this.cubeReads(scope);
    // [#12230] The dataset-scope channel (#10298) hands the strategy the
    // REGISTRY's compiled filter/measureFilters — shared across requests, so
    // it still carries the authored `{current_user_id}` literally. On the
    // dashboard door `DatasetExecutor` resolves its OWN copy into `where`, and
    // the strategy then ANDed the registry's unresolved twin as a conjunct:
    // `owner = $viewer AND owner = '{current_user_id}'` selects nothing —
    // #10298's "redundant and idempotent" claim holds only for token-free
    // filters. Resolve the channel per request, with the SAME instant as the
    // query's own fields.
    const getDatasetScope = this.resolvedDatasetScopeGetter(tokenCtx, reads.getDatasetScope);
    // The OBJECT-LEVEL gate, ahead of everything else on this path — including
    // the early return below, which is why it is not folded into the
    // read-scope pre-pass: a deployment that wired an admission provider and no
    // scope provider must still be gated, and the two questions have different
    // answers for the same caller ("no rows visible" vs "not permitted to
    // read"). `callCtx` is the ONE thing `query()` and `generateSql()` share,
    // so gating it covers the direct `/analytics/query` door, the `/analytics/sql`
    // echo door and — through `DatasetExecutor` — every dataset door.
    // [#20933] The set is derived ONCE here and handed to both questions, so
    // the objects admitted and the objects scoped are one value, not two calls.
    const objects = this.queryObjects(query, scope);
    // The door already asked about the objects the request names, before any
    // member was judged ({@link assertNamedObjectsAdmitted}); the read grant is
    // asked here for the rest of the set, a dataset's own filter and an
    // unresolved path included, so each object is asked about once per call.
    const unasked = (set: ReadonlySet<string>): string[] => [...set].filter((object) => !admitted.has(object));
    // [#38253] A relationship hop that names no field (`account.a.b`): past it
    // the hop resolver names each object after its alias (`account__a`), and
    // the admission below judged that name — `403 PERMISSION_DENIED` naming an
    // internal alias — before the hop gate could answer `400 INVALID_FIELD`.
    // So the objects the request really names are admitted first, in the same
    // order (exposure, then permission), and the two path refusals are asked
    // right behind them. A path neither refuses (one the configured allowlist
    // does not back, left to the strategy's refusal) falls through to the
    // full-set admission below, as before.
    const gatedCube = query.cube ? scope.getCube(query.cube) : undefined;
    const undeclaredHops = gatedCube ? this.undeclaredRelationshipHops(query, gatedCube) : [];
    if (gatedCube && undeclaredHops.length > 0) {
      const named = objectsBeforeUndeclaredHops(objects, undeclaredHops, this.cubeObjects(gatedCube));
      this.assertQueryObjectsExposed(named);
      await this.assertReadAdmitted(unasked(named), context);
      this.assertDimensionJoinsBacked(query, gatedCube, scope.getCompiledDataset(query.cube!)?.allowedRelationships);
      this.assertRelationshipHopsDeclared(query, gatedCube, reads.getAllowedRelationships(query.cube!));
    }
    // The generic-exit gate's object half over the FULL set — relationship
    // hops included, which only the resolved cube can name — ahead of the read
    // admission, in the data door's order: exposure first, permission second.
    this.assertQueryObjectsExposed(objects);
    await this.assertReadAdmitted(unasked(objects), context);
    // [#21120] …and the stored-metadata-body refusal — a hard product refusal,
    // not a permission check, so it runs ahead of (and independent of) the
    // field gate below whether or not a security provider is wired. A query
    // that names the stored body column of `sys_metadata` / `sys_metadata_history`
    // as a member would evaluate the stored body (a credential read exit), so it
    // is refused here on the same seam every other door uses. See
    // `stored-metadata-body-refusal.ts`.
    this.assertStoredMetadataBodyNotQueried(
      query,
      query.cube ? scope.getCube(query.cube) : undefined,
      query.cube ? reads.getDatasetScope(query.cube) : undefined,
    );
    // …and an object only a nested-relation condition reaches is asked the same
    // two questions before a field of it is judged by name below.
    await this.assertRelationTargetsAdmitted(
      query,
      query.cube ? scope.getCube(query.cube) : undefined,
      query.cube ? reads.getDatasetScope(query.cube) : undefined,
      context,
    );
    // …and the generic-exit gate's field half, beside it for the same reason:
    // a field declared `internal: true`, or of a credential type, is refused in
    // every member position, for every caller, whether or not a security
    // provider is wired.
    this.assertNoWithheldFieldsQueried(
      query,
      query.cube ? scope.getCube(query.cube) : undefined,
      query.cube ? reads.getDatasetScope(query.cube) : undefined,
    );
    // [#20917] …and the FIELD-level gate, right behind it and for the same
    // reason: every member the query names is judged here, once, so every
    // strategy — and the SQL echo — inherits the verdict by construction. The
    // cube is read from `scope` AFTER `ensureCube`, so a measure it minted for
    // this call is judged by the field it aggregates.
    await this.assertFieldsReadable(
      query,
      query.cube ? scope.getCube(query.cube) : undefined,
      query.cube ? reads.getDatasetScope(query.cube) : undefined,
      context,
    );
    // [#28258] …and a dotted dimension through a relationship path the
    // compiled dataset does not declare: `INVALID_FIELD` / 400, on every
    // strategy and the SQL echo. After the admission verdicts, so a path
    // naming an object the caller may not read keeps that object's 403
    // (#20933); before any strategy, so the native allowlist's
    // `DATASET_INVALID` no longer answers it.
    const allowedRelationships = query.cube ? scope.getCompiledDataset(query.cube)?.allowedRelationships : undefined;
    this.assertDimensionJoinsBacked(query, query.cube ? scope.getCube(query.cube) : undefined, allowedRelationships);
    // [#31944] …and a relationship hop that names no field of the object it
    // leaves (`nope.region`): on a hand-authored cube the hop resolver's alias
    // tier named an object the column gate below cannot probe, so it stood
    // down and the native strategy answered `DATABASE_ERROR` / 500. Before the
    // column gate, so a path is judged hop first, column last.
    this.assertRelationshipHopsDeclared(
      query,
      query.cube ? scope.getCube(query.cube) : undefined,
      query.cube ? reads.getAllowedRelationships(query.cube) : undefined,
    );
    // [#28558] …and a declared path to a column the related object does not
    // have, which reached SQL as a 500 on the native strategy. [#31881] On
    // every cube, a hand-authored one included: its path is judged against
    // the allowlist the native strategy enforces for it (a compiled dataset's
    // `include`, else the configured hook, else none), so a path that list
    // refuses keeps the strategy's refusal.
    this.assertRelationshipColumnsExist(
      query,
      query.cube ? scope.getCube(query.cube) : undefined,
      query.cube ? reads.getAllowedRelationships(query.cube) : undefined,
    );
    // [#21267] …and the order-key door: an `order` key must name a member this
    // query selects, or the query is refused `INVALID_FIELD` / 400
    // (`order-key-door.ts`). On this seam because it is the one `query()` and
    // `generateSql()` share, so both doors and both faces answer alike. After
    // the admission verdicts, so a key naming a field the caller may not read
    // keeps the 403 that field gets in every other position; before the read
    // scopes are resolved and before any strategy is selected.
    assertOrderKeysSelected(query);
    // #3602 — `context` rides along unconditionally. It is the ENGINE-side belt
    // (forwarded to `engine.aggregate`, where the middleware chain applies its
    // own RLS), so it must not be gated on the analytics-side belt being wired:
    // a deployment with no `getReadScope` provider is exactly the one that most
    // needs the engine to scope for it.
    if (!this.readScopeProvider) return { ...this.baseCtx, ...reads, context, getDatasetScope };
    // Pre-resolve the read scope for every object the strategy will scan (base,
    // declared joins, relationship paths — `queryObjects`, the set the admission
    // above read) BEFORE the synchronous SQL builder runs, since the
    // provider may be async (the production `security.getReadFilter` bridge).
    // The strategy then reads each object's filter synchronously from the map.
    const scopes = await this.resolveReadScopes(objects, context);
    // [#47765] Where only the read can tell, the strategy answers it, and
    // `queryIn` records the verdict.
    let relatedReach: RelatedReach | undefined;
    if (scope.rowRestriction) {
      const applies = await this.rowRestrictionApplies(query, scope, scopes, context);
      if (typeof applies === 'boolean') noteRowRestriction(scope.rowRestriction, applies);
      else relatedReach = { dimensions: applies };
    }
    return {
      ...this.baseCtx,
      ...reads,
      context,
      getDatasetScope,
      getReadScope: (objectName: string) => scopes.get(objectName) ?? null,
      // [#20933] …and the set itself, for the strategy that looks at the scopes
      // before it compiles (`NativeSQLStrategy`'s cross-field decline).
      readScopedObjects: [...objects],
      relatedReach,
    };
  }

  /**
   * [#12230] Copy-on-write expansion of filter placeholders across everything
   * a DIRECT analytics query compares on: `where` and each time dimension's
   * `dateRange` — the same positions `DatasetExecutor.resolveSelectionTokens`
   * covers for the dashboard door, minus the dataset-only channels it alone
   * carries (measure filters ride the dataset-scope getter below).
   *
   * The input is never mutated: a query object can be caller-owned metadata
   * (a saved report definition, a flow node's config) reused across requests,
   * and resolving in place would bake one request's user id into every later
   * render. Returns the SAME object when nothing resolved.
   */
  private resolveQueryTokens(
    query: AnalyticsQuery,
    tokenCtx: FilterTokenResolutionContext,
  ): AnalyticsQuery {
    const where = resolveFilterTokens(query.where, tokenCtx);
    const timeDimensions = query.timeDimensions?.map((td) => {
      if (td.dateRange == null) return td;
      const dateRange = resolveFilterTokens(td.dateRange, tokenCtx);
      return dateRange === td.dateRange ? td : { ...td, dateRange };
    });
    const tdChanged =
      timeDimensions !== undefined &&
      timeDimensions.some((td, i) => td !== query.timeDimensions![i]);
    if (where === query.where && !tdChanged) return query;
    const out = { ...query };
    if (where !== query.where) out.where = where;
    if (tdChanged) out.timeDimensions = timeDimensions;
    return out;
  }

  /**
   * [#12230] A per-request `getDatasetScope` whose answers have their filter
   * placeholders resolved against THIS caller. See `callCtx` for why the
   * registry's copy cannot be handed out raw. Token-free scopes pass through
   * by reference — `resolveFilterTokens` returns its input unchanged when the
   * tree holds no placeholder, so the common case allocates nothing.
   */
  private resolvedDatasetScopeGetter(
    tokenCtx: FilterTokenResolutionContext,
    getRawDatasetScope: CubeReads['getDatasetScope'],
  ): (cubeName: string) => DatasetScope | undefined {
    return (cubeName: string) => {
      const scope = getRawDatasetScope(cubeName);
      if (!scope) return scope;
      const filter = resolveFilterTokens(scope.filter, tokenCtx);
      const measureFilters = resolveFilterTokens(scope.measureFilters, tokenCtx);
      return filter === scope.filter && measureFilters === scope.measureFilters
        ? scope
        : { ...scope, filter, measureFilters };
    };
  }

  /**
   * Every object this query will READ — the cube's base object, every join the
   * cube declares, and every object a member the query names reaches through a
   * relationship path.
   *
   * ONE derivation, two consumers: {@link resolveReadScopes} scopes exactly
   * this set and {@link assertReadAdmitted} admits exactly this set, so the set
   * that is row-scoped and the set that is admitted are provably the same set
   * rather than two lists that agree today. It is a SUPERSET of what a strategy
   * actually scans (a declared join the query never uses is in it), which is
   * the safe direction: no scanned object is ever left ungated.
   *
   * [#20933] A relationship path is read whether or not the cube declares it.
   * A dotted member of an inferred cube, an authored member whose `sql` walks a
   * relationship the cube's `joins` never lists, a dotted member the query
   * names itself: `NativeSQLStrategy` joins the object at each hop
   * (`qualifyAndRegisterJoin`) and `ObjectQLStrategy` reads it to resolve the
   * related value. Those objects are in this set, so each is admitted and its
   * read scope reaches the strategy exactly as a declared join's does — the
   * strategies apply the scope of every object they read from this set, and
   * carry no rule of their own. Each hop's object is the one the field gate
   * attributes the hop's fields to ({@link namedQueryFields}), reused rather
   * than re-derived, so the field gate and this set can never name different
   * objects for the same hop.
   *
   * [#20986] That object comes from the one hop resolver (`hop-object.ts`):
   * the cube's join keyed by the path with its dots as `__`, else the
   * relationship field's declared `reference` ({@link hopReference}), else the
   * alias itself. An inferred cube declares no join, so a lookup named
   * differently from its target admits the TARGET, never the lookup's name;
   * the strategies join, scope and read the same object through the same
   * resolver.
   *
   * An unregistered cube yields the empty set — the query fails its own
   * cube-existence gate downstream, and inventing an object name here would
   * gate something the request never named.
   *
   * [#20356] The cube is resolved through the call's `scope`, the SAME scope
   * the strategy reads, so the objects admitted and scoped are the objects the
   * strategy will scan. For `queryDataset` that is the caller's own compiled
   * dataset — never a shared cube that happens to carry its name, whose objects
   * would gate a read the request never makes and leave its own read ungated.
   */
  private queryObjects(query: AnalyticsQuery, scope: CubeScope): Set<string> {
    if (!query.cube) return new Set<string>();
    const cube = scope.getCube(query.cube);
    if (!cube) return new Set<string>();
    const objects = this.cubeObjects(cube);
    for (const object of this.namedObjects(query, cube, this.cubeReads(scope).getDatasetScope(query.cube))) objects.add(object);
    return objects;
  }

  /** The objects the members and filters of `query` read a field of, each hop of a relationship path included. */
  private namedObjects(query: AnalyticsQuery, cube: Cube, datasetScope: DatasetScope | undefined): Set<string> {
    return new Set(namedQueryFields(query, cube, datasetScope, this.hopReference).map(({ object }) => object));
  }

  /**
   * [#42678] Whether a row-level restriction applies to what `query` reads,
   * from the `scopes` it is about to run under (`dataset-row-restriction.ts`).
   *
   * Narrower than {@link queryObjects} on purpose: a declared join the query
   * never uses is in that set, and no strategy applies its scope. Wider by the
   * relations a filter condition nests into, which the engine reads as the
   * caller: those are asked here, only when nothing else answered yes. One that
   * cannot be asked counts as restricted and refuses nothing — the engine
   * enforces that read, and this only words the answer.
   *
   * An object holding a middleware of its own (`hasObjectMiddleware`, the
   * question `NativeSQLStrategy` declines on) counts too, and so does one the
   * host cannot say that of: a read gate there narrows inside the engine
   * (`sys_audit_log`'s, in `@objectstack/plugin-audit`) and no read scope
   * names it. Whether it narrowed for this caller is not known here.
   *
   * [#47765] Answers the grouped dimensions to ask the read about, instead of
   * yes, when a restricted object supplies nothing but their values. Such a rule
   * leaves every record of the base object in the figures, and can only merge
   * groups. An object that a filter, a measure or a date window reads too can
   * leave records out, and is answered yes here.
   */
  private async rowRestrictionApplies(
    query: AnalyticsQuery,
    scope: CubeScope,
    scopes: ReadonlyMap<string, FilterCondition>,
    context: ExecutionContext | undefined,
  ): Promise<boolean | ReadonlySet<string>> {
    const cube = query.cube ? scope.getCube(query.cube) : undefined;
    if (!cube) return scopes.size > 0;
    const datasetScope = this.cubeReads(scope).getDatasetScope(query.cube!);
    const mayNarrow = (object: string) => this.baseCtx.hasObjectMiddleware?.(object) !== false;
    const restricted = (object: string) => scopes.has(object) || mayNarrow(object);
    const grouped = new Set(query.dimensions ?? []);
    // An order key that names a grouped dimension reads nothing the group does not.
    const order = Object.fromEntries(Object.entries(query.order ?? {}).filter(([key]) => !grouped.has(key)));
    const read = this.namedObjects({ ...query, dimensions: [], order }, cube, datasetScope);
    if (typeof cube.sql === 'string' && cube.sql.trim()) read.add(cube.sql.trim());
    if ([...read].some(restricted)) return true;
    for (const target of this.relationTargets(query, cube, datasetScope)) {
      if (mayNarrow(target)) return true;
      try {
        if ((await this.readScopeProvider?.(target, context)) != null) return true;
      } catch {
        return true;
      }
    }
    const labelled = [...grouped].filter((dimension) => (
      [...this.namedObjects({ cube: query.cube, measures: [], dimensions: [dimension] }, cube, undefined)].some(restricted)
    ));
    return labelled.length > 0 && new Set(labelled);
  }

  /**
   * The cube's own part of {@link queryObjects}: its base object and every
   * join it declares. The draft-preview branch asks this part alone — it holds
   * the COMPILED dataset rather than a query naming it (reaching for the
   * registry there would make the gate depend on a registration side effect),
   * and it evaluates the executor's queries over the base object's drafted seed
   * rows in memory, so it reads no object through a relationship path. One a
   * query names all the same is asked about before a field of it is judged
   * ({@link assertRelatedObjectsAdmitted}).
   */
  private cubeObjects(cube: Cube): Set<string> {
    const objects = new Set<string>();
    if (typeof cube.sql === 'string' && cube.sql.trim()) {
      objects.add(cube.sql.trim());
    }
    const joins = (cube as { joins?: Record<string, { name?: string }> }).joins;
    if (joins) {
      for (const [alias, j] of Object.entries(joins)) {
        objects.add(j?.name ?? alias);
      }
    }
    return objects;
  }

  /**
   * The OBJECT-LEVEL read gate, asked at this door for every object the query
   * will read, BEFORE a strategy is selected.
   *
   * Placement is the whole point. The `NativeSQLStrategy` compiles a statement
   * and runs it through the driver's raw `execute()`, which no middleware sits
   * in front of, so it could never inherit the admission the ObjectQL path gets
   * from `engine.aggregate`. Asking HERE — once, ahead of the chain — makes the
   * two strategies give the SAME verdict by construction instead of by each
   * carrying its own copy of the check, which is the arrangement that produced
   * the divergence in the first place.
   *
   * A no-op when no provider is wired — a host that constructs this service
   * without `admitObjectRead`. `AnalyticsServicePlugin` always wires one, so a
   * deployment with no security service is NOT this case: on the in-repo
   * kernels the bridge's lookup throws and the provider refuses, fail-closed,
   * `SERVICE_UNAVAILABLE` / 503 (`plugin.ts`,
   * `admission-bridge-resolution.test.ts`).
   */
  private async assertReadAdmitted(
    objects: Iterable<string>,
    context: ExecutionContext | undefined,
  ): Promise<void> {
    const provider = this.readAdmissionProvider;
    if (!provider) return;
    await assertObjectsReadable(objects, provider, context, this.logger);
  }

  /**
   * The OBJECT half of the generic-exit gate (`api-exposure-door.ts`): every
   * object in `objects` must be exposed for the aggregate operation by the
   * spec's one decision, or the query is refused with the data door's code —
   * `404 OBJECT_API_DISABLED` / `405 OBJECT_API_METHOD_NOT_ALLOWED`.
   *
   * Asked twice per call, on purpose. Once at each door's entry, over the
   * objects the request names before any cube is inferred or compiled — so a
   * refused request mints nothing, not even in its own request scope — and once
   * in {@link callCtx} over the full {@link queryObjects} set (relationship
   * hops included), ahead of the read admission: the data door judges the
   * exposure declaration before the permission check, and so does this one.
   */
  private assertQueryObjectsExposed(objects: Iterable<string>): void {
    // [#35525] Ahead of the exposure decision, in the data route's order
    // (`assertObjectRegistered` refuses a disabled package's object before any
    // exposure is judged), and whether or not a declaration probe is wired:
    // every door and both asks above run through here, so an object of a
    // disabled package — the base object, a declared join, a hop — answers the
    // data route's `404 OBJECT_PACKAGE_DISABLED` on all of them.
    const set = [...objects];
    if (this.isObjectPackageDisabled) assertObjectsOfServedPackages(set, this.isObjectPackageDisabled);
    objects = set;
    const provider = this.objectDeclarationProvider;
    if (!provider) {
      if (!this.warnedNoObjectDeclaration) {
        this.warnedNoObjectDeclaration = true;
        this.logger.warn(
          '[Analytics] no getObjectDeclaration hook configured — the generic-exit gates (an object\'s ' +
            '`enable.apiEnabled` / `apiMethods`, a field\'s `internal: true` or credential type) are INACTIVE for this service. ' +
            'AnalyticsServicePlugin wires the hook from the data engine; a host constructing AnalyticsService ' +
            'by hand supplies getObjectDeclaration. Reported once.',
        );
      }
      return;
    }
    assertObjectsExposed(objects, provider, this.logger);
  }

  /**
   * [#22663] The REGISTRATION face of the object half: a definition entering
   * the shared registry — a configured cube, a dataset {@link registerDataset}
   * compiled, a cube written to {@link cubeRegistry} directly — is refused when
   * its base object or a declared join ({@link cubeObjects}, the set the query
   * face's first ask reads) is one the spec's decision denies the aggregate
   * operation. Such a cube could never answer: every query of it is refused
   * `404 OBJECT_API_DISABLED` / `405 OBJECT_API_METHOD_NOT_ALLOWED`, so
   * publishing it through `getMeta` advertised a cube that does not work.
   *
   * Thrown, located, in the query face's codes; the constructor turns it into
   * its per-definition warning. Cannot answer, do not block — the
   * compile-time probes' tiering (#5115): an object with no declaration yet
   * (registration runs inside the plugin's `init()`, before a later plugin's
   * objects are registered) or a lookup that throws is not refused here, and
   * the query face still judges it at every query. No provider wired: no gate,
   * as on the query face, which reports that once at the first query.
   */
  private assertRegistrable(kind: RegisteredDefinitionKind, cube: Cube): void {
    const provider = this.objectDeclarationProvider;
    if (!provider) return;
    assertDefinitionExposed(kind, cube.name, this.cubeObjects(cube), provider);
  }

  /**
   * The FIELD half of the generic-exit gate: a member that evaluates a field
   * its object withholds on every exit — declared `internal: true`, or of a
   * credential type (`secret` / `password`) — as a dimension, a measure's
   * input, a filter or sort key, a dataset filter or a relationship hop's
   * column is refused `400 INVALID_FIELD`. A credential field's one accepted
   * position is a has-a-value check in a filter. The members are resolved by
   * {@link namedQueryFields}, the resolver the field gate and the strategies
   * share, so the gate and the statement can never disagree about which field
   * a member reads; {@link writtenFilterFields} adds what a filter names
   * without binding it.
   */
  private assertNoWithheldFieldsQueried(
    query: AnalyticsQuery,
    cube: Cube | undefined,
    datasetScope: DatasetScope | undefined,
  ): void {
    const provider = this.objectDeclarationProvider;
    if (!provider || !cube) return;
    assertNoWithheldFieldNamed(
      [
        ...namedQueryFields(query, cube, datasetScope, this.hopReference),
        ...writtenFilterFields(query, cube, datasetScope, this.hopReference, declaredReferenceTarget(provider)),
      ],
      provider,
      this.logger,
    );
  }

  /**
   * The object half for the objects a filter reaches only inside a
   * nested-relation condition: exposure, as the data door asks it of a
   * relation's target, then the object read grant, which the engine asks when
   * it reads the target as the caller. Both come before the target's fields are
   * judged. {@link queryObjects} leaves them out because no strategy here reads
   * them (the engine does, as the caller); a refusal about one of their fields
   * still must not come before these answers. A condition under a field that is
   * no relation reaches no object here and is the engine's to refuse.
   */
  private async assertRelationTargetsAdmitted(
    query: AnalyticsQuery,
    cube: Cube | undefined,
    datasetScope: DatasetScope | undefined,
    context: ExecutionContext | undefined,
  ): Promise<void> {
    const targets = this.relationTargets(query, cube, datasetScope);
    if (targets.size === 0) return;
    this.assertQueryObjectsExposed(targets);
    await this.assertReadAdmitted(targets, context);
  }

  /** The objects {@link assertRelationTargetsAdmitted} asks about. */
  private relationTargets(
    query: AnalyticsQuery,
    cube: Cube | undefined,
    datasetScope: DatasetScope | undefined,
  ): Set<string> {
    const targets = new Set<string>();
    const provider = this.objectDeclarationProvider;
    if (!provider || !cube) return targets;
    const own = typeof cube.sql === 'string' ? cube.sql.trim() : '';
    // A lookup that throws reached no answer: the object is asked about below,
    // where the same throw refuses the query fail-closed.
    const declares = (object: string): boolean => {
      try {
        return !!provider(object) || !!this.isObjectPackageDisabled?.(object);
      } catch {
        return true;
      }
    };
    for (const { object } of writtenFilterFields(query, cube, datasetScope, this.hopReference, declaredReferenceTarget(provider))) {
      if (object !== own && !targets.has(object) && declares(object)) targets.add(object);
    }
    return targets;
  }

  /**
   * The objects a request names before any cube is inferred or compiled: an
   * authored cube's base object and declared joins, or — for a name no cube
   * answers — the name itself, which is the object the ad-hoc path would infer
   * a cube over.
   */
  private namedCubeObjects(name: string, scope: CubeScope): Set<string> {
    const cube = scope.getCube(name);
    return cube ? this.cubeObjects(cube) : new Set([name]);
  }

  /**
   * The generic-exit gate's object half and the object-level read admission,
   * asked at the cube doors ({@link queryIn}, {@link generateSqlIn}) BEFORE
   * {@link ensureCube} judges a member. The refusals there are about the
   * object's fields (their names, their declared types), so they are answers
   * only a caller admitted to the object is owed: every other caller gets the
   * admission's own answer, whatever its members name.
   *
   * Asked first over what the name alone reads: an authored cube's base object
   * and declared joins, or the object a cube is inferred over. Then over every
   * object a member reaches through a relationship path, read off the cube as
   * {@link ensureCube} resolves it (inferred here for that reading alone, and
   * registered nowhere). Past a hop that names no field there is no object to
   * ask about ({@link objectsBeforeUndeclaredHops}).
   *
   * Answers the objects it admitted, which {@link callCtx} does not ask about
   * again when it asks over the full {@link queryObjects} set.
   */
  private async assertNamedObjectsAdmitted(
    query: AnalyticsQuery,
    scope: CubeScope,
    context: ExecutionContext | undefined,
  ): Promise<ReadonlySet<string>> {
    const name = query.cube!;
    const authored = scope.getCube(name);
    // [#3867] A name with no registered cube is about to be read as an object,
    // and on the raw-SQL path as a physical table. Verify it names a registered
    // object BEFORE that, and before the admission is asked about it, so an
    // unknown name keeps its `404 CUBE_NOT_FOUND` for every caller. A
    // registered Cube needs no such check: it was authored, and its `sql` is
    // whatever it declares.
    if (!authored) this.assertInferableCube(name);
    const own = this.namedCubeObjects(name, scope);
    this.assertQueryObjectsExposed(own);
    await this.assertReadAdmitted(own, context);

    const cube = authored ?? this.inferCubeFromQuery(query);
    const related = await this.assertRelatedObjectsAdmitted(query, cube, this.cubeReads(scope).getDatasetScope(name), own, context);
    return new Set([...own, ...related]);
  }

  /**
   * The second question of {@link assertNamedObjectsAdmitted}, which the draft
   * preview asks of each query it evaluates as well: every object `query` and
   * the filters of `datasetScope` read through a relationship path, less `own`,
   * the objects already asked about. Answers the objects it admitted.
   */
  private async assertRelatedObjectsAdmitted(
    query: AnalyticsQuery,
    cube: Cube,
    datasetScope: DatasetScope | undefined,
    own: ReadonlySet<string>,
    context: ExecutionContext | undefined,
  ): Promise<ReadonlySet<string>> {
    const related = objectsBeforeUndeclaredHops(
      this.namedObjects(query, cube, datasetScope),
      this.undeclaredRelationshipHops(query, cube),
      own,
    );
    for (const object of own) related.delete(object);
    this.assertQueryObjectsExposed(related);
    await this.assertReadAdmitted(related, context);
    return related;
  }

  /**
   * {@link assertNamedObjectsAdmitted} for the dataset door: the same two
   * questions over the dataset's base object and every object its `include`
   * paths reach, before its members are judged and before it is compiled, both
   * of which refuse in words about those objects' fields and relationships. A
   * path is followed to its first segment that names no relationship; the
   * compiler refuses that one, to a caller admitted to every object before it.
   */
  private async assertDatasetObjectsAdmitted(dataset: Dataset, context: ExecutionContext | undefined): Promise<void> {
    const objects = new Set<string>([dataset.object]);
    for (const path of dataset.include ?? []) {
      let object: string | undefined = dataset.object;
      for (const relationship of path.split('.')) {
        object = this.hopReference(object, relationship);
        if (object === undefined) break;
        objects.add(object);
      }
    }
    this.assertQueryObjectsExposed(objects);
    await this.assertReadAdmitted(objects, context);
  }

  /**
   * [#20917] The FIELD-LEVEL read gate, asked at this door for every field the
   * query names, BEFORE a strategy is selected — `NativeSQLStrategy` compiles
   * members straight into a statement no middleware sees, so the engine's field
   * guard could never reach it. See `field-read-admission.ts`.
   *
   * [#20965] A member that resolves to neither a field nor `'*'` is refused
   * here too, `PERMISSION_DENIED` / 403, ahead of the field verdicts on its
   * object ({@link namedQueryFields}).
   *
   * A no-op when no provider is wired (a host that constructs this service
   * without `getReadableFields`; the plugin always wires one) or when the query
   * names no field.
   */
  /**
   * [#21156] The member-SHAPE gate, asked at the door for every member the
   * caller named — BEFORE inference mints it into the cube and before a
   * strategy compiles it. A member that is neither a column reference (a field,
   * a relationship path, or `'*'`) nor a member the cube's author declared is
   * refused `PERMISSION_DENIED` / 403, the SAME refusal the field-level gate
   * reaches where it judges (#21153), whoever the caller is and whatever the
   * tier.
   *
   * It is the tier-independent complement of {@link assertFieldsReadable}: that
   * gate is a no-op with no field reader wired and stands down on an object its
   * reader answers `undefined` for, which is exactly where caller-supplied text
   * that is not a column reference reached `NativeSQLStrategy`'s statement as
   * written. See `field-read-admission.ts`.
   *
   * ## Judged against the cube BEFORE inference
   *
   * `authorCube` is `scope.getCube(name)` as it stood before {@link ensureCube}
   * inferred one — `undefined` for an ad-hoc query, which {@link
   * inferCubeFromQuery} would mint every caller member into. A probe cube with
   * the base object but NO declared members stands in for that case, so a
   * caller member laundered into an inferred dimension still reads as
   * caller-supplied. A dataset's own filter is author text and is deliberately
   * not judged here (no `datasetScope` is passed); #21153's gate judges it
   * where it applies.
   *
   * ## The measure position
   *
   * {@link namedQueryFields} skips a measure the cube does not declare (both
   * strategies refuse one it does not carry), so a caller-named measure that
   * {@link inferCubeFromQuery} MINTS — its `sql` built from the caller's own
   * text by {@link inferMeasure} — is not in that list. Judged on the inferred
   * cube (the judged tier), the minted measure reads as a declared expression
   * member and #21153 refuses it; in the ungated tiers nothing did, and the
   * caller's text reached the aggregate position of the statement verbatim.
   * So the inferred `sql` is judged here too, against the same rule, before a
   * strategy compiles it: a caller-named measure must reduce — after
   * {@link inferMeasure}'s suffix strip, the no-suffix default included — to
   * `count` / `'*'` or to a column reference, or it is refused. Author-declared
   * measures are skipped (handled where #21153 / the parse #20943 judge them),
   * and a dotted non-qualifier measure has already been refused by #5918 in
   * {@link ensureCube} ahead of this.
   */
  private assertCallerMembersResolvable(
    query: AnalyticsQuery,
    authorCube: Cube | undefined,
    context: ExecutionContext | undefined,
    scope: CubeScope,
  ): void {
    const name = query.cube;
    if (!name) return;
    const probeCube: Cube =
      authorCube ?? ({ name, title: name, sql: name, measures: {}, dimensions: {} } as Cube);
    const named = namedQueryFields(query, probeCube, undefined, this.hopReference);
    assertCallerMembersJudgeable(named, this.logger, context);
    this.assertCallerMeasuresResolvable(query, probeCube, authorCube, scope.getCompiledDataset(name)?.durations, context);
  }

  /**
   * [#21156] The measure position of {@link assertCallerMembersResolvable},
   * which `namedQueryFields` does not carry. `probeCube` is that method's probe
   * (the author cube, or a member-less stand-in for an ad-hoc query).
   *
   * [#28172] A method of its own so the draft preview, which mints a
   * caller-named measure with the same {@link mintCallerMeasures} and
   * evaluates it, refuses the same spellings before it aggregates them.
   */
  private assertCallerMeasuresResolvable(
    query: AnalyticsQuery,
    probeCube: Cube,
    authorCube: Cube | undefined,
    durations: Readonly<Record<string, DurationMeasureSpec>> | undefined,
    context: ExecutionContext | undefined,
  ): void {
    const name = probeCube.name;
    const baseObject = typeof probeCube.sql === 'string' ? probeCube.sql.trim() : '';
    if (!baseObject || !BARE_IDENTIFIER.test(baseObject)) return;
    for (const measure of query.measures ?? []) {
      if (typeof measure !== 'string' || measure === '') continue;
      // Author-declared measures are not this gate's business. [#25778] A
      // dataset's duration measure is one, declared beside the cube.
      if (authorCube && declaredMemberEntry(authorCube, measure, 'measure')) continue;
      if (durationMeasureIn(durations, measure, name)) continue;
      const inferredSql = inferredCallerMeasureSql(measure, name);
      // `null` — a dotted non-qualifier measure #5918 already refused — and a
      // column reference (`'*'`, a bare identifier, a relationship path) both
      // pass; anything else is caller text reaching the aggregate unjudged.
      if (
        inferredSql === null ||
        inferredSql === '*' ||
        BARE_IDENTIFIER.test(inferredSql) ||
        IDENTIFIER_PATH.test(inferredSql)
      ) {
        continue;
      }
      this.logger.warn(
        `[Analytics] field-level read admission refused caller-named measure "${measure}" on ` +
          `"${baseObject}" (user ${String((context as { userId?: unknown } | undefined)?.userId ?? 'unknown')}) — ` +
          `it reduces to a source that is not a column reference, so no field it aggregates can be ` +
          `judged, in any tier (fail-closed)`,
      );
      throw fieldReadUnjudgeableError(baseObject, measure);
    }
  }

  private async assertFieldsReadable(
    query: AnalyticsQuery,
    cube: Cube | undefined,
    datasetScope: DatasetScope | undefined,
    context: ExecutionContext | undefined,
  ): Promise<void> {
    const provider = this.readableFieldsProvider;
    if (!provider || !cube) return;
    const named = namedQueryFields(query, cube, datasetScope, this.hopReference);
    if (named.length === 0) return;
    await assertNamedFieldsReadable(
      named,
      provider,
      context,
      (object) => this.getObjectFieldNames?.(object),
      this.logger,
      this.queryableFieldsProvider,
    );
  }

  /**
   * [#21120] Refuse a query that names the stored body column of
   * `sys_metadata` / `sys_metadata_history` as a dimension, measure, filter or
   * sort key. The members are resolved the SAME way the strategies and the
   * field gate resolve them ({@link namedQueryFields}), so the refusal reaches
   * the auto-inferred `sys_metadata` cube and an inline dataset that names the
   * body field alike. See `stored-metadata-body-refusal.ts` for why the body
   * column is refused rather than projected on this door.
   *
   * Unconditional — not gated on a security provider — because the body is a
   * credential read exit on every deployment, and evaluating it is a
   * disclosure regardless of who the caller is.
   */
  private assertStoredMetadataBodyNotQueried(
    query: AnalyticsQuery,
    cube: Cube | undefined,
    datasetScope: DatasetScope | undefined,
  ): void {
    if (!cube) return;
    // The members, and the columns a nested-relation condition names on the
    // object it reaches ({@link writtenFilterFields}): the engine evaluates
    // those on the related object, so the family's columns are refused there
    // as in a member of the table's own.
    const provider = this.objectDeclarationProvider;
    const refusal = storedMetadataBodyAnalyticsRefusal([
      ...namedQueryFields(query, cube, datasetScope, this.hopReference),
      ...(provider ? writtenFilterFields(query, cube, datasetScope, this.hopReference, declaredReferenceTarget(provider)) : []),
    ]);
    if (refusal) throw refusal;
  }

  /**
   * [#21177] The dimension/measure `field` text of a dataset handed to
   * {@link queryDataset} is judged here, and main did not judge it:
   * {@link answerDataset} compiles the dataset into a cube whose members read as
   * DECLARED, so a dimension/measure whose `field` is a raw expression resolves to
   * a declared cube member whose `sql` is that expression — and #21156's
   * {@link assertCallerMembersResolvable} leaves a DECLARED expression member to
   * the field-level gate (#20965), which stands down with no field reader
   * wired and on an object its reader answers `undefined` for. In those tiers
   * the expression reached `NativeSQLStrategy`'s statement as written.
   *
   * ## Every branch that supplies the dataset
   *
   * The service cannot tell where the dataset came from, so the judgement does not
   * depend on it. The `/analytics/dataset/query` route hands this door an INLINE
   * dataset (`body.dataset`, the caller's own text) and a SAVED one alike — it
   * loads `body.datasetName` from metadata and calls the same
   * {@link queryDataset} — and the build probe calls it with a saved dataset too.
   * One uniform refusal here is the safer reading: a saved dataset whose `field` is
   * an expression is refused exactly as an inline one is. No shipped dataset
   * carries a non-column `field`. Refusing such a `field` when it is AUTHORED is
   * the job of the dataset schema's own retirement of expression fields, not of
   * this door.
   *
   * ## The refusal
   *
   * A `field` that is not a column reference names no field the admission can
   * attribute, so it is refused through main's {@link assertCallerMembersJudgeable}
   * / {@link fieldReadUnjudgeableError} — `PERMISSION_DENIED` / 403, the SAME
   * refusal #21156 reaches, no new error code — for EVERY caller (admin included)
   * and whether or not a security provider is wired, BEFORE the dataset is
   * compiled, so no such expression reaches a strategy (the draft-preview branch
   * included). It names the dimension/measure, never the `field` expression
   * behind it.
   *
   * ## Boundary
   *
   * Only the dataset's OWN `field` text is judged here. The dataset's `filter`,
   * the selection's `runtimeFilter` and the query's members are lowered into the
   * compiled query's `where` / member list by `DatasetExecutor` and are already
   * judged by #21156 on the query path (`callCtx` →
   * {@link assertCallerMembersResolvable}), so this gate does not re-judge them. A
   * dataset registered through the configuration door ({@link registerDataset})
   * and queried by cube name runs through {@link query}, not here; its members
   * stay with the field gate / the parse (#20943), exactly as #21156 leaves them.
   *
   * A derived measure references other measures BY NAME (the spec enforces that),
   * so it carries no `field` to judge.
   */
  private assertDatasetFieldsJudgeable(dataset: Dataset, context: ExecutionContext | undefined): void {
    const object = typeof dataset.object === 'string' ? dataset.object : '';
    const caller: NamedRead[] = [];
    for (const d of dataset.dimensions ?? []) {
      if (typeof d.field === 'string' && d.field !== '' && !isColumnReferenceSql(d.field)) {
        caller.push({ object, member: d.name, expression: true, declared: false });
      }
    }
    for (const m of dataset.measures ?? []) {
      if ((m as { derived?: unknown }).derived) continue;
      // [#25778] A duration measure reads its `from` and `to`. Text that is no
      // column reference is caller content the statement would read unjudged;
      // a column reference that is not one bare name is the compiler's to
      // refuse (`DATASET_INVALID`), as it would be for any malformed key.
      const duration = (m as { duration?: { from?: unknown; to?: unknown } }).duration;
      if (duration && [duration.from, duration.to].some((c) => typeof c === 'string' && c !== '' && !isColumnReferenceSql(c))) {
        caller.push({ object, member: m.name, expression: true, declared: false });
        continue;
      }
      if (typeof m.field === 'string' && m.field !== '' && !isColumnReferenceSql(m.field)) {
        caller.push({ object, member: m.name, expression: true, declared: false });
      }
    }
    assertCallerMembersJudgeable(caller, this.logger, context);
  }

  /**
   * Resolve the read scope (tenant + RLS `FilterCondition`) for the base object
   * AND every object the query reads through a join or a relationship path,
   * keyed by object name. This is the async pre-pass that lets the synchronous
   * strategy enforce scoping even when the provider (security `getReadFilter`)
   * resolves asynchronously.
   *
   * The object set is {@link queryObjects} — the one the admission reads, a
   * SUPERSET of what the strategy actually scans, so no scanned object is ever
   * left unscoped.
   *
   * Fail-closed: if the provider throws for an object, the whole query is
   * rejected rather than emitting SQL with that object unscoped.
   *
   * [commit 54b3d1d4a] And the rejection DECLARES itself. This throw lands inside
   * {@link AnalyticsService.queryDataset}'s catch, whose first question is
   * `hasDeclaredErrorEnvelope` and whose second is {@link isMissingSourceError}
   * — six substrings over driver phrasing, three of which are what a registry
   * or security refusal naturally says. Bare, this refusal reached the caller
   * as a confident empty chart the day its wording drifted into one of them;
   * enveloped, it is re-thrown before the wording is ever read.
   */
  private async resolveReadScopes(
    objects: Iterable<string>,
    context: ExecutionContext | undefined,
  ): Promise<Map<string, FilterCondition>> {
    const map = new Map<string, FilterCondition>();
    const provider = this.readScopeProvider;
    if (!provider) return map;

    for (const object of objects) {
      let filter: FilterCondition | null | undefined;
      try {
        filter = await provider(object, context);
      } catch (e) {
        // Deny the entire query — never fall through to unscoped SQL.
        this.logger.error?.(
          `[Analytics] read-scope resolution failed for object "${object}" — ` +
          `rejecting query (fail-closed, ADR-0021 D-C)`,
          e instanceof Error ? e : new Error(String(e)),
        );
        // ⛔ The message is unchanged, deliberately: commit 54b3d1d4a's fix is the
        // DECLARATION, not a luckier string. Rewording to dodge the sniffer
        // would leave the next author to rediscover the mine.
        throw readScopeUnresolvedError(
          `[Analytics] read-scope resolution failed for "${object}"; query denied (fail-closed).`,
        );
      }
      if (filter != null) map.set(object, filter);
    }
    return map;
  }

  /**
   * Execute an analytical query by delegating to the first capable strategy.
   *
   * A strategy can discover only AT EXECUTION TIME that the underlying driver
   * cannot serve it — the canonical case is NativeSQLStrategy on an in-memory
   * driver, whose `execute()` returns null for raw SQL (the auto-bridge throws
   * `RAW_SQL_UNSUPPORTED`). That is a capability miss, not a query error: fall
   * back to the next capable strategy (e.g. ObjectQLStrategy over the
   * aggregate bridge) instead of failing — or worse, fabricating empty rows.
   * Any other error propagates untouched.
   */
  async query(queryInput: AnalyticsQuery, context?: ExecutionContext): Promise<AnalyticsResult> {
    // [#47076] The order of an explicit window, on the caller's own text and
    // at the public doors alone (`date-range-order.ts`).
    assertDateRangesInOrder(queryInput?.timeDimensions);
    // The deployment's read limits (`OS_DATA_*`, `@objectstack/types`'
    // `query-read-limits.ts`) judge the caller's own window here, at the
    // public door, and never inside `queryIn`: the dataset executor's
    // sub-queries (totals, measure-scoped passes) run unwindowed by design and
    // are judged as the one selection `queryDataset` was asked for.
    const read: QueryReadRequest = {
      surface: 'analytics',
      object: String(queryInput?.cube ?? ''),
      limit: queryInput?.limit,
      offset: queryInput?.offset,
    };
    const plan = planQueryReadWindow(read, resolveQueryReadLimits(), this.logger);
    const windowed = plan.limit !== queryInput?.limit ? { ...queryInput, limit: plan.limit } : queryInput;
    const result = await this.queryIn(this.requestScope(), windowed, context)
      .catch((e: unknown) => this.discloseWithheldField(e, context));
    assertQueryReadRows(read, plan, result.rows?.length ?? 0, this.logger);
    return result;
  }

  /**
   * Rethrow `error`. When a field gate refused a field a DISABLED package
   * withholds ({@link WithheldFieldDisclosure}), its sentence becomes the one
   * naming that package, but only for a caller admitted both to the object
   * that owns the field ({@link AnalyticsServiceConfig.admitObjectRead}) and
   * to that withheld field ({@link AnalyticsServiceConfig.getMetadataReadableWithheldFields}),
   * the two answers main's `_withheldFields` projection keeps an entry by.
   * Every other caller, and every caller when either answer is absent, is not
   * an admission or throws, keeps the typo sentence a field that does not
   * exist gets: it is not told the field exists. (Where the read admission is
   * wired, a caller it does not admit to the object is refused before any
   * field gate runs, so it never reaches this question.) The envelope
   * (`code`, `status`, `field`, `object`, `param`, the member key) is the
   * gate's either way. Asked at each public door that runs the gates
   * ({@link query}, {@link queryDataset}, {@link generateSql}), so the gates
   * stay synchronous and the question is asked only on a refusal.
   */
  private async discloseWithheldField(error: unknown, context: ExecutionContext | undefined): Promise<never> {
    const disclosure = error instanceof Error
      ? (error as Error & { [WITHHELD_FIELD_DISCLOSURE]?: WithheldFieldDisclosure })[WITHHELD_FIELD_DISCLOSURE]
      : undefined;
    if (disclosure) {
      // Judged once, here: taken off before the question is asked, so a caller
      // further out that catches this refusal and rethrows it through a door
      // of its own cannot have it judged again, and the verdict served is the
      // one reached for this door's caller.
      delete (error as Error & { [WITHHELD_FIELD_DISCLOSURE]?: WithheldFieldDisclosure })[WITHHELD_FIELD_DISCLOSURE];
      if (await this.withheldFieldDisclosable(disclosure, context)) (error as Error).message = disclosure.message;
    }
    throw error;
  }

  /**
   * Whether `context` may be told the withheld field `disclosure` names exists:
   * the two answers `resolveObjectSchemaMaskPosture` (`@objectstack/metadata-core`)
   * keeps a `_withheldFields` entry by, both asked for the object that owns the
   * field. The field's withheld readability first, then the object's read
   * admission, in that order as there. Fails closed on each: a member absent,
   * an answer that is not an array naming the field or not `true`, a throw.
   */
  private async withheldFieldDisclosable(disclosure: WithheldFieldDisclosure, context: ExecutionContext | undefined): Promise<boolean> {
    const askField = this.metadataReadableWithheldFields;
    const askObject = this.readAdmissionProvider;
    if (!askField || !askObject) return false;
    try {
      const fields = await askField(disclosure.object, context);
      if (!Array.isArray(fields) || !fields.includes(disclosure.field)) return false;
      return (await askObject(disclosure.object, context)) === true;
    } catch {
      return false;
    }
  }

  /**
   * {@link query} with the cube name resolved through `scope`, the call's own
   * request scope: an empty one for `/analytics/query` (#20381), and the
   * compiled dataset's for the queries `queryDataset` runs through
   * `DatasetExecutor` (#20356). One body for both, so every gate below asks the
   * same question whichever scope answers the name. Neither door publishes
   * what the call mints (#20381).
   */
  private async queryIn(
    scope: CubeScope,
    askedQuery: AnalyticsQuery,
    context?: ExecutionContext,
  ): Promise<AnalyticsResult> {
    const queryInput = inContextZone(askedQuery, context);
    // A query that names no cube — `cube` absent or the empty string — is
    // refused before any other gate, as the typed `VALIDATION_FAILED` / 400
    // the HTTP doors answer for the same body; a plain Error here read as a
    // 500 to the caller (`cube-name-refusal.ts`).
    if (!queryInput.cube) {
      throw cubeNameRequiredError(queryInput.cube);
    }
    // `analytics_cube.public` — first, ahead of token resolution, cube
    // inference, admission and every strategy: a hidden cube is refused
    // whatever else the request carries, and the refusal leaves the registry
    // exactly as it found it. Asked of `scope`, the same scope that answers
    // the name below: a `queryDataset` call's own compiled cube (visible)
    // answers its name there, so a dataset named like a hidden configured
    // cube runs as itself instead of being refused — a refusal there would
    // be an oracle for which names are hidden.
    this.assertCubePublic(queryInput.cube, scope);
    // The generic-exit gate's object half, before any cube is inferred: an
    // `apiEnabled: false` object answers the data door's 404 here, and the
    // request mints nothing.
    this.assertQueryObjectsExposed(this.namedCubeObjects(queryInput.cube, scope));

    // [#12230] Expand `{current_user_id}` / date-macro placeholders at THIS
    // seam — before strategy selection — so every strategy compiles the same
    // resolved values. The ObjectQL strategy's engine bridge resolves tokens
    // itself (framework#3582), but `NativeSQLStrategy` compiles a raw
    // `SELECT … WHERE` and bound the literal text: one vocabulary, two
    // verdicts, and the losing verdict was a plausible zero ("you have no
    // work") on every user-scoped widget. One instant for the whole call —
    // query fields and the dataset-scope channel below must not straddle a
    // period boundary. An unresolvable placeholder throws the resolver's
    // `FILTER_TOKEN_*` 400 instead of charting zero.
    const tokenCtx = filterTokenContextFrom(context, new Date());
    // `analytics_cube.dimensions.granularities` — the cube's declared default
    // bucket, filled in before the gates and strategy selection run, so both
    // see the query that will actually be bucketed.
    const query = withDeclaredGranularityDefaults(
      this.resolveQueryTokens(queryInput, tokenCtx),
      scope.getCube(queryInput.cube),
    );

    // [#21156] The pre-inference cube: `undefined` here means the ad-hoc path
    // will mint one, so every member the caller named must stand on its own.
    const authorCube = scope.getCube(query.cube!);
    // The read admission, ahead of every refusal that speaks of a field.
    const admitted = await this.assertNamedObjectsAdmitted(query, scope, context);
    this.ensureCube(query, scope);
    // [#21156] Refuse a caller-named member that is not a column reference and
    // names no declared member — in every tier, before a strategy compiles it.
    // After `ensureCube` so a non-existent cube/object still answers 404 first.
    this.assertCallerMembersResolvable(query, authorCube, context, scope);
    assertBalanceApplied(query, scope.getCompiledDataset(query.cube!)?.balances);
    assertReverseSignApplied(query, scope.getCompiledDataset(query.cube!)?.reversedSigns);
    const ctx = await this.callCtx(query, context, tokenCtx, scope, admitted);
    // [#47765] The strategy answers over every group, which a windowed statement
    // has only as a count.
    const asked = ctx.relatedReach && !groupCountRequestOf(query) ? withGroupCountRequest(query, {}) : query;
    let skip: Set<AnalyticsStrategy> | undefined;
    for (;;) {
      const strategy = this.resolveStrategy(query, ctx, skip);
      // [#25778] Asked of every strategy the loop lands on, the runtime
      // fallback's included.
      this.assertDurationMeasuresServed(query, scope, strategy);
      this.logger.debug(`[Analytics] Query on cube "${query.cube}" → ${strategy.name}`);
      try {
        // [#8286] ONE gate, every strategy. This is the single seam a strategy
        // result leaves the service through — `NativeSQLStrategy` returns the
        // statement it ran, `ObjectQLStrategy` renders a representative one,
        // and `FallbackDelegateStrategy` passes through whatever the delegated
        // service minted (e.g. `MemoryAnalyticsService`, which always echoes).
        // Gating any one of those would leave the others serving, which is the
        // shape the defect already had.
        //
        // `analytics_cube.measures.format` is described at the same seam, for
        // the same reason: whichever strategy answered, the measure columns
        // leave with the format the cube declares.
        //
        // [#21044] …and with the `type` the dataset door's one rule gives a
        // `min` / `max` over a temporal column (`time`), read off the cube
        // measure and the column's declaration, never off the rows.
        const result = await strategy.execute(asked, ctx);
        if (ctx.relatedReach && scope.rowRestriction) noteRowRestriction(scope.rowRestriction, ctx.relatedReach.every !== true);
        const cube = scope.getCube(query.cube!);
        return this.applySqlEchoPolicy(
          withMeasureResultTypes(
            withDeclaredMeasureFormats(result, query, cube),
            query,
            cube,
            this.sourceFieldMeta && ((object, field) => this.sourceFieldMeta?.(object, field)?.type),
            this.hopReference,
          ),
        );
      } catch (e) {
        if ((e as { code?: string })?.code === 'RAW_SQL_UNSUPPORTED') {
          this.logger.warn(
            `[Analytics] ${strategy.name} cannot run on this driver (raw SQL unsupported) — falling back to the next strategy.`,
          );
          (skip ??= new Set()).add(strategy);
          continue;
        }
        // No read answered, so nothing was shown to be complete.
        if (ctx.relatedReach && scope.rowRestriction) noteRowRestriction(scope.rowRestriction, true);
        throw e;
      }
    }
  }

  /**
   * [#8286] Withhold the executed statement unless this host enabled the echo.
   *
   * Applied at {@link query}, which is the response-assembly seam for BOTH
   * faces that serve callers: `/api/v1/analytics/query` calls it directly, and
   * `queryDataset` reaches it through `DatasetExecutor`, so a dataset response
   * inherits the same verdict without a second gate to keep in step.
   * `generateSql` — the dedicated `/api/v1/analytics/sql` dry-run route — is
   * deliberately NOT gated: asking for the statement is that route's entire
   * purpose, and it is the surface a debugging author is meant to use.
   *
   * What the echo disclosed, and why "it is only a table name" understates it:
   * the statement carries the compiled read scope, i.e. the SHAPE of the
   * isolation predicate (`"sys_user"."id" IN ($2, $3, …)` rather than an
   * `organization_id` comparison) plus its bound-parameter arity, which counts
   * the caller's own org membership. No wall was breached by it — the echo is
   * information disclosure, and this is the disclosure closing.
   */
  private applySqlEchoPolicy(result: AnalyticsResult): AnalyticsResult {
    if (this.debugSql || result?.sql === undefined) return result;
    // Copy-and-delete rather than mutate: the strategy (or a delegated
    // fallback service) owns the object it returned, and a cached result on
    // the other side of that boundary must not lose a field because this
    // service handed it to a caller once.
    const withheld: AnalyticsResult = { ...result };
    delete withheld.sql;
    return withheld;
  }

  /**
   * Compile a `dataset` (ADR-0021) with this service's probes. Pure: it
   * registers nothing, and both dataset doors compile through it — the
   * registration door {@link registerDataset} and the request door
   * {@link queryDataset}, which never registers (#20356).
   */
  private compile(dataset: Dataset): CompiledDataset {
    // An `include` hop over a relationship field a DISABLED package withholds:
    // the resolver reads the served object, so it answers nothing and the
    // compiler refuses the dataset `DATASET_INVALID` / 400 as a stale path.
    // The refusal stands (a query over a withheld field stays refused); the
    // hop is noted here so it can carry the sentence naming the package, which
    // the public door serves only to a caller admitted to that field
    // ({@link discloseWithheldField}).
    const resolver = this.relationshipResolver;
    const withheld = this.getWithheldExtensionFields;
    let withheldHop: WithheldFieldDisclosure | undefined;
    const resolveHop: RelationshipResolver | undefined = resolver && withheld
      ? (fromObject, rel) => {
          const resolved = resolver(fromObject, rel);
          if (!resolved) withheldHop = withheldFieldDisclosure(withheld, `Dataset '${dataset.name}' includes relationship`, rel, fromObject);
          return resolved;
        }
      : resolver;
    try {
      return this.compileWith(dataset, resolveHop);
    } catch (e) {
      if (withheldHop && e instanceof Error && (e as { code?: unknown }).code === 'DATASET_INVALID') carryWithheldDisclosure(e, withheldHop);
      throw e;
    }
  }

  /** {@link compile}'s compiler call, over `resolver`. */
  private compileWith(dataset: Dataset, resolver: RelationshipResolver | undefined): CompiledDataset {
    // #5115 — the datasource/federation probes turn a cross-datasource join
    // from a query-time explosion into a compile-time rejection. Both are
    // optional and tiered "cannot answer, do not block" inside the compiler.
    return compileDataset(dataset, resolver, {
      getObjectDatasource: this.getObjectDatasource,
      isExternalObject: this.isExternalObject,
      // [#16737 / #16099] …and the aggregate × field-type compatibility table
      // (`@objectstack/spec`, #16353) is decidable from the same declared type
      // the result-column enrichment already reads. Same source, one call
      // shape, so a host that wired `sourceFieldMeta` gets the compile-time
      // refusal with no second hook to remember.
      declaredValueShape: (object: string, field: string) => {
        const meta = this.sourceFieldMeta?.(object, field);
        if (typeof meta?.type !== 'string' || meta.type === '') return undefined;
        return { type: meta.type, multiple: meta.multiple === true };
      },
      // [ADR-0144, M0-3] …and the declared currency off the same hook, so the
      // compile-time currency guards judge exactly what the column would print.
      declaredCurrency: this.declaredCurrency,
      // [ADR-0158 U7 R1] …and the record unit field off the same hook, the one
      // the cube's record-unit door requires a grouping by.
      declaredRecordUnit: (object: string, field: string) => {
        const meta = this.sourceFieldMeta?.(object, field);
        return meta ? { unitField: meta.unitField } : undefined;
      },
    });
  }

  /**
   * [ADR-0144, M0-3] A field's declared currency off `sourceFieldMeta`: what
   * the compile-time currency guards judge, and what a derived measure's
   * column reads its resolved currency through (`enrichResultColumns`).
   */
  private readonly declaredCurrency = (object: string, field: string): DeclaredCurrency | undefined => {
    const meta = this.sourceFieldMeta?.(object, field);
    if (!meta) return undefined;
    return {
      type: meta.type,
      defaultCurrency: meta.defaultCurrency,
      currencyField: meta.currencyField,
      currencyMode: meta.currencyMode,
      homeAmountField: meta.homeAmountField,
    };
  };

  /**
   * Compile a `dataset` (ADR-0021) and register its Cube + join allowlist in the
   * SHARED registry, so every caller can query it by name and `getMeta` lists
   * it. This is the configuration door — the constructor's `datasets`, or an
   * embedder holding the service — and it overwrites whatever the registry held
   * under the name, which is why no request path calls it: `queryDataset`
   * compiles into a request scope instead (#20356). Idempotent. Returns the
   * compiled dataset.
   *
   * [#22663] Throws, registering nothing, when the dataset's base object or a
   * joined object is one the API does not serve for the aggregate operation
   * ({@link assertRegistrable}).
   */
  registerDataset(dataset: Dataset): CompiledDataset {
    const compiled = this.compile(dataset);
    // Judged as the DATASET first, so the refusal names what the caller
    // registered. The registry's own admission asks the same question of the
    // same compiled cube on the next line, and answers the same.
    this.assertRegistrable('dataset', compiled.cube);
    this.cubeRegistry.register(compiled.cube);
    this.datasetRegistry.set(dataset.name, compiled);
    return compiled;
  }

  /**
   * [#20356] The {@link CubeScope} one call runs in: a `queryDataset` call's
   * own compiled dataset answers its name, every other name reads the shared
   * scope, and what the call mints (`ensureCube`'s inference or measure
   * augmentation) stays here and is dropped with the call.
   *
   * [#20381] The ad-hoc doors (`query()`, `generateSql()`) run in one with no
   * compiled dataset, so nothing they mint reaches the shared registry — not
   * before `callCtx` has admitted the request, and not after: an inferred cube
   * is dropped with its call exactly as an appended measure is.
   */
  private requestScope(compiled?: CompiledDataset, rowRestriction?: RowRestrictionRequest): CubeScope {
    const shared = this.sharedScope;
    const cubes = new Map<string, Cube>();
    if (compiled) cubes.set(compiled.cube.name, compiled.cube);
    return {
      getCube: (cubeName) => cubes.get(cubeName) ?? shared.getCube(cubeName),
      getCompiledDataset: (cubeName) =>
        compiled && cubeName === compiled.cube.name ? compiled : shared.getCompiledDataset(cubeName),
      register: (cube) => {
        cubes.set(cube.name, cube);
      },
      datasetDoor: compiled !== undefined,
      rowRestriction,
    };
  }

  /**
   * [#20356] The face `DatasetExecutor` queries through for one `queryDataset`
   * call. `query()` is {@link queryIn} over the call's scope — the same body,
   * gates and strategy chain as {@link query}, with the cube name answered by
   * the call's own dataset. `getMeta` is the shared discovery, unchanged: the
   * executor never asks it, and a request's dataset is not published.
   */
  private scopedService(scope: CubeScope): IAnalyticsService {
    return {
      query: (query, context) => this.queryIn(scope, query, context),
      getMeta: (cubeName) => this.getMeta(cubeName),
    };
  }

  /**
   * [ADR-0149 D4] Whether this service carries every admission hook
   * `AnalyticsServicePlugin` wires: the exposure declarations
   * (`getObjectDeclaration`), the object read grant (`admitObjectRead`) and
   * the field pair (`getReadableFields`, `getQueryableFields`).
   *
   * A service built by hand without them answers with the gates INACTIVE —
   * the exposure gate warns once and passes, the read admission returns
   * without a word — which is a legitimate configuration for a host that has
   * no security service, and is never one the dataset AI tools may serve
   * from: they read on a caller's behalf, so they refuse unless every gate
   * the REST door asks is live (`dataset-tools.ts`).
   */
  hasPluginWiredAdmission(): boolean {
    return this.objectDeclarationProvider !== undefined
      && this.readAdmissionProvider !== undefined
      && this.readableFieldsProvider !== undefined
      && this.queryableFieldsProvider !== undefined;
  }

  /**
   * [ADR-0149 D2] The dataset AI tools bound to THIS service — the seam the
   * MCP bridges and the product AI reach through the kernel's `'analytics'`
   * service, so neither host imports this package. `createDatasetTools` with
   * `analytics` set to this service; `definitions` on the answer is
   * {@link getDatasetToolDefinitions}. Refuses at every call unless
   * {@link hasPluginWiredAdmission}. [#35707] The executor logs through this
   * service's logger unless `deps` names one.
   */
  datasetTools(deps: Omit<DatasetToolsDeps, 'analytics'>): DatasetTools {
    return createDatasetTools({ logger: this.logger, ...deps, analytics: this });
  }

  /**
   * [ADR-0149 D2/D4] What `list_datasets` may list of `dataset` for the caller
   * in `context` — asked of the SAME gates every query of the dataset passes,
   * through the same methods, never a copy of them:
   *
   * 1. The dataset as a whole: its `field` text is judgeable
   *    ({@link assertDatasetFieldsJudgeable}) and it compiles
   *    ({@link compile}); then exposure ({@link assertQueryObjectsExposed}) and
   *    the object read grant ({@link assertReadAdmitted}) over its base object
   *    and every `include` target ({@link cubeObjects}). A refusal here makes
   *    the dataset ABSENT — the answer a dataset that does not exist gets, the
   *    `CUBE_NOT_FOUND` shape (`cube-visibility.ts`).
   * 2. Each member, as the one-member query `DatasetExecutor` would issue for
   *    it (a derived measure as the base measures it reaches), with the
   *    dataset's own filter and the measure's scoped filter riding the
   *    dataset-scope channel exactly as on the query path: the stored-body and
   *    withheld-field refusals ({@link assertStoredMetadataBodyNotQueried},
   *    {@link assertNoWithheldFieldsQueried}) refuse it for EVERY caller, so it
   *    is omitted without a word to the caller and reported to the server log
   *    as an author defect, once per name (the refusal's own `warn` is
   *    written each time a member is judged); the field-level admission
   *    ({@link assertFieldsReadable}, `field-read-admission.ts`) refuses it for
   *    THIS caller, so it is omitted and `withheld` says so.
   *
   * A gate that could not reach a verdict (a provider that threw — the 503
   * `SERVICE_UNAVAILABLE` shape — or an error carrying no status) is never read
   * as a verdict either way: the dataset or member is left out and
   * `unresolved` is set, so the catalogue says it is partial instead of
   * claiming an absence it did not establish.
   */
  async admitDatasetCatalogEntry(
    dataset: Dataset,
    context?: ExecutionContext,
  ): Promise<DatasetCatalogAdmission> {
    let compiled: CompiledDataset;
    try {
      this.assertDatasetFieldsJudgeable(dataset, context);
      compiled = this.compile(dataset);
    } catch (e) {
      // Refused for every caller: an author defect, not a withholding.
      this.reportDatasetCatalogDefect(`${dataset.name}`, e);
      return { admitted: false, unresolved: false };
    }
    const objects = this.cubeObjects(compiled.cube);
    try {
      this.assertQueryObjectsExposed(objects);
      await this.assertReadAdmitted(objects, context);
    } catch (e) {
      return { admitted: false, unresolved: !isAdmissionVerdict(e) };
    }

    // The filters keyed as a query of the dataset keys them, so a member is
    // judged by the filter it would run with.
    const { compiled: asked } = bindDatasetFiltersToObjectFields(compiled, {} as DatasetSelection, this.getObjectFieldNames?.(dataset.object));
    const cube = asked.cube;
    const datasetScope: DatasetScope = {
      filter: asked.filter,
      measureFilters: asked.measureFilters,
      measureDurations: asked.durations,
    };
    const dimensions = new Set<string>();
    const measures = new Set<string>();
    let withheld = false;
    let unresolved = false;
    const judge = async (member: string, query: AnalyticsQuery): Promise<boolean> => {
      const targets = this.relationTargets(query, cube, datasetScope);
      try {
        if (targets.size > 0) this.assertQueryObjectsExposed(targets);
      } catch (e) {
        // Not served to anyone, so an author defect and not a withholding.
        if (isAdmissionVerdict(e)) this.reportDatasetCatalogDefect(`${dataset.name}.${member}`, e);
        else unresolved = true;
        return false;
      }
      try {
        if (targets.size > 0) await this.assertReadAdmitted(targets, context);
      } catch (e) {
        if (isAdmissionVerdict(e)) withheld = true;
        else unresolved = true;
        return false;
      }
      try {
        this.assertStoredMetadataBodyNotQueried(query, cube, datasetScope);
        this.assertNoWithheldFieldsQueried(query, cube, datasetScope);
      } catch (e) {
        this.reportDatasetCatalogDefect(`${dataset.name}.${member}`, e);
        return false;
      }
      try {
        await this.assertFieldsReadable(query, cube, datasetScope, context);
        return true;
      } catch (e) {
        if (isAdmissionVerdict(e)) withheld = true;
        else unresolved = true;
        return false;
      }
    };
    for (const d of dataset.dimensions ?? []) {
      const query: AnalyticsQuery = { cube: cube.name, dimensions: [d.name], measures: [] };
      if (await judge(`dimensions.${d.name}`, query)) dimensions.add(d.name);
    }
    for (const m of dataset.measures ?? []) {
      let base: string[];
      try {
        base = [...expandSelectedMeasures([m.name], compiled.derived).base];
      } catch (e) {
        this.reportDatasetCatalogDefect(`${dataset.name}.measures.${m.name}`, e);
        continue;
      }
      // A duration measure reads its two columns off the dataset-scope
      // channel (`measureDurations`), which `namedQueryFields` reads for a
      // measure named here, as on the query path.
      const query: AnalyticsQuery = { cube: cube.name, measures: base, dimensions: [] };
      if (await judge(`measures.${m.name}`, query)) measures.add(m.name);
    }
    return { admitted: true, dimensions, measures, withheld, unresolved };
  }

  /**
   * [#42700] Whether EVERY query of `dataset` is refused to the caller in
   * `context` because that caller may not read an object behind it: the base
   * object or an `include` target. This is the verdict a menu asks before it
   * serves an entry that opens on the dataset.
   *
   * It answers `true` for one state only, and it asks the gates the query asks,
   * through the same methods: the dataset compiles, every object behind it is
   * declared and served by the API, and the object read grant answered a denial
   * (`403 PERMISSION_DENIED`). Every other state answers `false`:
   *
   * - the caller may read every object;
   * - the dataset is refused for every caller: it does not compile, its `field`
   *   text is not judgeable, or an object behind it is not registered, is
   *   switched off for the API or belongs to a disabled package. That is an
   *   author's defect, not a fact about this caller;
   * - a gate reached no verdict (a provider threw), or this service does not
   *   carry the admission hooks ({@link hasPluginWiredAdmission}).
   *
   * {@link admitDatasetCatalogEntry} answers the first and the second state of
   * a dataset it does not admit alike, and it judges each dimension and measure
   * as well, which this question does not need: a field the caller may not read
   * takes a member away, not the dataset.
   */
  async isDatasetReadRefused(dataset: Dataset, context?: ExecutionContext): Promise<boolean> {
    if (!this.hasPluginWiredAdmission()) return false;
    const mayRead = this.readAdmissionProvider!;
    try {
      // The common answer first, before anything is compiled: with no `include`
      // the base object is all that is judged.
      const baseReadable = await mayRead(dataset.object, context);
      if (baseReadable && !dataset.include?.length) return false;
      this.assertDatasetFieldsJudgeable(dataset, context);
      const objects = this.cubeObjects(this.compile(dataset).cube);
      for (const object of objects) if (!this.objectDeclarationProvider!(object)) return false;
      this.assertQueryObjectsExposed(objects);
      if (!baseReadable) return true;
      for (const object of objects) if (object !== dataset.object && !(await mayRead(object, context))) return true;
      return false;
    } catch {
      // Refused for every caller, or a gate that reached no verdict. The query
      // door reports both when somebody runs the query.
      return false;
    }
  }

  /**
   * The objects behind `dataset` whose read grant refuses the caller in
   * `context`, for a dataset that is refused for that reason alone: it
   * compiles, every object behind it is served, and each grant was judged.
   * Empty in every other state, a dataset refused for every caller among them.
   * It asks what {@link admitDatasetCatalogEntry} asked, which answers one
   * "not admitted" for all of them.
   *
   * @internal For the dataset tools' "not found" answer (`dataset-tools.ts`).
   */
  async readRefusedObjectsOf(dataset: Dataset, context?: ExecutionContext): Promise<string[]> {
    const mayRead = this.readAdmissionProvider;
    if (!mayRead) return [];
    try {
      this.assertDatasetFieldsJudgeable(dataset, context);
      const objects = [...this.cubeObjects(this.compile(dataset).cube)];
      this.assertQueryObjectsExposed(objects);
      const refused: string[] = [];
      for (const object of objects) if (!(await mayRead(object, context))) refused.push(object);
      return refused;
    } catch {
      return [];
    }
  }

  /**
   * [ADR-0149 D2] The author-surface report for a dataset or member the
   * catalogue leaves out for EVERY caller: logged once per name, at `warn`
   * (a functional degradation — the member is missing from the AI's
   * catalogue, visibly), never shown to the caller: naming an `internal` field
   * would disclose that it exists, and a credential field's member can be
   * queried by nobody, so it is no entry of a catalogue (ADR-0100). Public so the
   * dataset tools report a saved dataset that fails its parse through the
   * same line (`dataset-tools.ts`).
   *
   * `locale` is given when the dataset is valid as written and its translation
   * for that language is what refuses it: the line then names the language and
   * not every caller. It is logged once per name and reason, so a second
   * language with a defect of its own is reported too.
   */
  reportDatasetCatalogDefect(name: string, error: unknown, locale?: string): void {
    const reason = error instanceof Error ? error.message : String(error);
    const key = locale === undefined ? name : JSON.stringify([name, reason]);
    if (this.reportedCatalogDefects.has(key)) return;
    this.reportedCatalogDefects.add(key);
    if (locale !== undefined) {
      this.logger.warn(
        `[Analytics] dataset AI catalogue: "${name}" is left out of list_datasets for callers in ${locale} — its ` +
          `translation for that language is refused, and a query of it there with it (${reason}). The dataset is valid ` +
          'as written: fix the translation. Reported once per defect.',
      );
      return;
    }
    this.logger.warn(
      `[Analytics] dataset AI catalogue: "${name}" is left out of list_datasets for every caller — a query of ` +
        `it is refused whoever asks (${reason}). Fix the dataset definition; until then no AI caller sees it. ` +
        'Reported once.',
    );
  }

  /**
   * [ADR-0021, ADR-0149 D1] Refuse a selection member the dataset does not
   * declare — `INVALID_FIELD` / 400, before anything is read.
   *
   * The dataset is a declarative, closed surface: a dashboard tile, a report,
   * `POST /analytics/dataset/query` (single and batch) and the AI tool all
   * quote its `measures[].name` / `dimensions[].name`. This method used to
   * mint a measure the dataset does not declare (`count`, a raw field read as
   * its `sum`, an `<field>_sum` suffix spelling) and group by a raw field named
   * as a dimension or time dimension, so a tile could show a number labelled
   * as a dataset metric that the dataset never defines. The rule is
   * {@link undeclaredSelectionMembers}, the one `query_dataset` asks; an
   * inline dataset (a Studio draft) is judged against its own declaration.
   * The cube door, {@link query}, is not a dataset and keeps its ad-hoc
   * members.
   *
   * The refusal names the members THIS caller may use, from the catalogue's
   * admission ({@link admitDatasetCatalogEntry}), asked only on this refusal
   * path. A caller the admission does not admit at all is answered by the read
   * gate the query would have asked (403, or 503 when it cannot decide), never
   * with a member list. A declared member the caller may not read is not
   * judged here: it still reaches the field gate (403).
   */
  private async assertSelectionMembersDeclared(
    dataset: Dataset,
    compiled: CompiledDataset,
    selection: DatasetSelection,
    context?: ExecutionContext,
  ): Promise<void> {
    const undeclared = undeclaredSelectionMembers(dataset, selection ?? ({} as DatasetSelection));
    if (undeclared.length === 0) return;
    const admission = await this.admitDatasetCatalogEntry(dataset, context);
    if (!admission.admitted) {
      const objects = this.cubeObjects(compiled.cube);
      this.assertQueryObjectsExposed(objects);
      await this.assertReadAdmitted(objects, context);
    }
    throw undeclaredMembersRefusal(dataset, undeclared, admission.admitted ? admission : undefined);
  }

  /**
   * Execute a semantic-layer dataset (ADR-0021). Compiles the dataset (saved or
   * inline draft — Studio preview) for THIS call, then runs the selection
   * through the `DatasetExecutor` with the request context so tenant/RLS
   * scoping (D-C) is applied. See {@link IAnalyticsService.queryDataset}.
   *
   * [#20356] Nothing here writes the shared registries. The compiled dataset
   * lives in a request scope: its name means the caller's definition for this
   * call's queries and nothing else, so a dataset named like a configured cube
   * neither replaces that cube nor re-publishes it, whatever the request's
   * admission answers.
   *
   * [#20644] Every answer names the dataset's base object as `object`
   * (`AnalyticsResult.object`), whatever dimensions were selected and whether
   * or not rows came back. It is set here, once, on the path every exit of
   * {@link answerDataset} leaves through — the draft-preview return, the
   * degraded "backing object unavailable" return and the main return — so an
   * exit added later inherits it instead of needing its own copy. `query()`
   * never passes through here, so a cube answer carries none.
   *
   * [query_dataset totalGroups] `options.groupCount` asks for the number of
   * groups the selection formed before its window cut them, written to the
   * request's slot by the statement that grouped and cut them, or as the
   * length of a whole grid the executor or the ObjectQL face windowed in
   * memory (`dataset-group-count.ts`). The draft-preview read and the degraded
   * "backing object unavailable" answer count nothing.
   *
   * [#42678] `options.rowRestriction` asks whether a row-level restriction
   * kept anything back from the answer, or may have (`dataset-row-restriction.ts`).
   * The draft-preview read leaves it unset.
   *
   * [#47780] `options.labelLocale` is the language the answer's texts are in:
   * option labels and the label sort, standard unit names, column headers and
   * the no-value label. Absent, the context's. It decides nothing else.
   *
   * [#45042] `options.filterOptionLabels` asks for the option labels of fields
   * the selection's filter names (`dimension-labels.ts`), answered once the
   * query ran, for the fields this caller may be told of. [#45413] So does
   * `options.notAnOption`, for the filter's values that are none of their field's options or, [#47764] on a
   * reference field, the id of no record this caller can read (`filter-reference-values.ts`).
   */
  async queryDataset(
    dataset: Dataset,
    selection: DatasetSelection,
    context?: ExecutionContext,
    options?: { previewDrafts?: boolean; groupCount?: GroupCountRequest; rowRestriction?: RowRestrictionRequest; filterOptionLabels?: FilterOptionLabelRequest; notAnOption?: NotAnOptionRequest; labelLocale?: string },
  ): Promise<AnalyticsResult> {
    // [#47076] As in {@link query}.
    assertDateRangesInOrder(selection?.timeDimensions);
    // The deployment's read limits judge the selection's own window — the
    // one a report or dashboard asked for — before anything runs (see
    // {@link query} for why not per sub-query).
    const read: QueryReadRequest = {
      surface: 'analytics',
      object: dataset.object,
      limit: selection?.limit,
      offset: selection?.offset,
    };
    const plan = planQueryReadWindow(read, resolveQueryReadLimits(), this.logger);
    const windowed = plan.limit !== selection?.limit ? { ...selection, limit: plan.limit } : selection;
    const answer = await this.answerDataset(dataset, windowed, context, options)
      .catch((e: unknown) => this.discloseWithheldField(e, context));
    assertQueryReadRows(read, plan, answer.rows?.length ?? 0, this.logger);
    // A copy rather than a write onto `answer`, which may be the very object a
    // strategy returned (the same ownership rule `applySqlEchoPolicy` keeps).
    return { ...answer, object: dataset.object };
  }

  /**
   * The body of {@link queryDataset}. None of its exits sets `object`: the
   * caller sets it once, for all of them.
   */
  private async answerDataset(
    dataset: Dataset,
    selection: DatasetSelection,
    context?: ExecutionContext,
    options?: { previewDrafts?: boolean; groupCount?: GroupCountRequest; rowRestriction?: RowRestrictionRequest; filterOptionLabels?: FilterOptionLabelRequest; notAnOption?: NotAnOptionRequest; labelLocale?: string },
  ): Promise<AnalyticsResult> {
    // The generic-exit gate's object half, then the read admission, on every
    // object the dataset declares, before it is judged or compiled and before
    // the draft-preview branch reads seed rows.
    await this.assertDatasetObjectsAdmitted(dataset, context);
    // [#21177] The dataset's own dimension/measure `field` text — inline or saved,
    // whichever branch supplied it — is judged here: a `field` that is not a
    // column reference is refused ahead of compile and the draft-preview branch,
    // so no such expression reaches a strategy (`PERMISSION_DENIED` / 403, the one
    // judge, every tier). See {@link assertDatasetFieldsJudgeable}.
    this.assertDatasetFieldsJudgeable(dataset, context);
    const compiled = this.compile(dataset);
    // [ADR-0021, ADR-0149 D1] The selection names only the members the
    // dataset declares, judged here — after the dataset compiled, before the
    // draft-preview branch and before anything is read — on every face this
    // method serves. See {@link assertSelectionMembersDeclared}.
    await this.assertSelectionMembersDeclared(dataset, compiled, selection, context);
    this.logger.debug(`[Analytics] queryDataset "${dataset.name}" (object=${dataset.object}, include=${(dataset.include ?? []).join(',') || '—'})`);

    // [#47078] The period of a balance, while its macros are still written.
    if (compiled.balances) {
      const balances = [...expandSelectedMeasures(selection.measures ?? [], compiled.derived).base].flatMap((m) => compiled.balances?.[m] ?? []);
      const asked = bindDatasetFiltersToObjectFields(compiled, selection, this.getObjectFieldNames?.(dataset.object));
      if (balances.length > 0) assertBalancePeriodInOrder(asked.compiled.cube, balances, asked.selection.runtimeFilter);
    }

    // [#30526] Tokens resolved ONCE, here, for every reader of the filters: the
    // executor, which computes the numbers (its own resolution is then the
    // identity), and `drillScopes` below, which states the same filters to the
    // drill. Two resolutions could straddle a period boundary, and the drill
    // would list another period than the number counted.
    const resolved = resolveSelectionTokens(compiled, selection, context);
    // [#25814] …and the dataset's filters keyed by the OBJECT fields they name,
    // never by a member that happens to share the name: see
    // `dataset-filter-field-binding.ts`. Bound ONCE, before the two faces part,
    // so the draft preview and the live door — and on each of them the gates
    // and the evaluator — read one query.
    const bound = bindDatasetFiltersToObjectFields(resolved.compiled, resolved.selection, this.getObjectFieldNames?.(dataset.object));

    // [#46033] What an instant bound of a compared window names on its column.
    const isDateColumn = (dimension: string): boolean => {
      const field = dataset.dimensions?.find((d) => d.name === dimension)?.field;
      if (field === undefined) return false;
      // A column reached through a relationship has its type on the related object.
      const object = columnObjectOf(resolved.compiled.cube, dataset.object, field, this.hopReference);
      return this.sourceFieldMeta?.(object, field.slice(field.lastIndexOf('.') + 1))?.type === 'date';
    };
    // ── ADR-0037 P3 — draft data preview ────────────────────────────────────
    // When the request renders the as-if-published world AND the base object
    // has a PENDING seed draft, evaluate the selection over the seed's rows in
    // memory (a query-evaluating proxy feeds the unchanged DatasetExecutor, so
    // measure filters / compareTo / derived measures all behave identically).
    // No pending seed → fall through to the real engine: published objects
    // keep charting live data even inside a preview.
    if (options?.previewDrafts && this.draftRowsResolver) {
      let seedRows: Record<string, unknown>[] | null = null;
      try {
        seedRows = await this.draftRowsResolver(dataset.object, context);
      } catch (e) {
        this.logger.warn(`[Analytics] draft preview resolver failed for "${dataset.object}" — falling back to live data: ${String((e as Error)?.message ?? e)}`);
      }
      if (seedRows) {
        // The draft-preview branch evaluates in memory and never reaches
        // `query()`, so it is the ONE dataset path that does not inherit
        // `callCtx`'s gate. Same gate, same helper, asked here rather than a
        // second implementation — drafted seed rows are still this object's
        // rows, and a caller who may not read the object may not read its
        // pending seed either.
        this.assertQueryObjectsExposed(this.cubeObjects(compiled.cube));
        await this.assertReadAdmitted(this.cubeObjects(compiled.cube), context);
        this.logger.debug(`[Analytics] queryDataset "${dataset.name}" → preview over ${seedRows.length} drafted seed row(s)`);
        // [#20917] …and the field-level gate, per query the executor issues,
        // over the same compiled dataset: a drafted seed row carries the same
        // fields the published ones do.
        const previewed = bound.compiled;
        const previewScope: DatasetScope = {
          filter: previewed.filter,
          measureFilters: previewed.measureFilters,
          measureDurations: previewed.durations,
        };
        const previewService = {
          query: async (q: AnalyticsQuery) => {
            // [#28172] A measure the dataset does not declare is minted and
            // judged as the published path's `ensureCube` mints and judges it:
            // `amount_sum` is `SUM(amount)` here too, and a spelling whose
            // field the object does not have (`nope`, `ghost_avg`) is refused
            // with the same `INVALID_FIELD` / 400. Before, the evaluator read
            // every undeclared measure as `count(*)` — a plausible row count
            // under a typo, and the wrong number under a working spelling.
            // The gates below and the evaluator read the cube WITH the minted
            // measures, as the published gates read the cube after
            // `ensureCube`, so a minted measure is judged by the field it
            // aggregates.
            // [ADR-0021] No undeclared SELECTION member reaches this branch
            // now: `assertSelectionMembersDeclared` refuses it above, before
            // the branch, so the minting described above no longer serves a
            // caller-named measure on this path.
            const minted = mintCallerMeasures(q.measures, previewed.cube, previewed.cube.name, previewed.durations);
            const cube: Cube = Object.keys(minted).length > 0
              ? { ...previewed.cube, measures: { ...previewed.cube.measures, ...minted } }
              : previewed.cube;
            // The read admission, ahead of every refusal that speaks of a
            // field, over the objects a live query of the same cube asks about.
            await this.assertRelatedObjectsAdmitted(q, cube, previewScope, this.cubeObjects(cube), context);
            // The gates run in `ensureCube`'s order, then `query()`'s, so a
            // query with two mistakes is answered about the same one first on
            // every face. [#28201] …and an undeclared dimension is judged as
            // `ensureCube` judges it: one whose field the object does not have
            // (`bogus`) is refused `INVALID_FIELD` / 400 with the same message,
            // where the evaluator grouped every row under one `null` key. One
            // that names a real field (`amount`) groups by it, here as there.
            // [ADR-0021] An undeclared selection dimension no longer reaches
            // this branch (`assertSelectionMembersDeclared` refuses it first);
            // these gates now meet only a declared member over a stale field.
            this.assertMeasureFields(q, cube, Object.keys(previewed.cube.measures), true, previewed.durations);
            this.assertDimensionFields(q, cube, Object.keys(previewed.cube.dimensions), true);
            // [#28257] …and the structured-JSON dimension door (#20807): a
            // grouped dimension over a `json` column is refused there, where
            // the evaluator grouped by each row's object value.
            this.assertDimensionsGroupScalarColumns(q, cube);
            // [#21044] …and the aggregate × field-type table: a minted
            // `region_sum` over a text field is refused there, and here it
            // would sum no number at all and read `0`.
            this.assertMeasureFieldTypes(q, cube);
            // [ADR-0144 D6] …and the record-currency door: a draft preview
            // must not serve the sum across currencies that the published
            // dataset refuses.
            this.assertRecordCurrencyGrouped(q, cube);
            // [ADR-0158 U7 R1] …and its twin over a record-mode quantity.
            this.assertRecordUnitGrouped(q, cube);
            // [#28257] …and the `where` field gate (#5669), last in
            // `ensureCube`: a filter member whose field the object does not
            // have (a `runtimeFilter` typo) is refused `INVALID_FIELD` / 400
            // with `param: 'where'`, where the evaluator matched no row and
            // served `[]` — or, under an `$or`, served the other arm's rows.
            this.assertWhereFields(q, cube, Object.keys(previewed.cube.dimensions));
            // [#21156] `query()` asks the caller-member gate after `ensureCube`.
            this.assertCallerMeasuresResolvable(q, previewed.cube, previewed.cube, previewed.durations, context);
            // [#21120] The body-column refusal rides this preview path too —
            // a drafted seed row carries the same stored body the published
            // ones do.
            this.assertStoredMetadataBodyNotQueried(q, cube, previewScope);
            // …and the generic-exit gate's field half: a drafted seed row
            // carries the same withheld fields the published ones do.
            await this.assertRelationTargetsAdmitted(q, cube, previewScope, context);
            this.assertNoWithheldFieldsQueried(q, cube, previewScope);
            await this.assertFieldsReadable(q, cube, previewScope, context);
            // [#28258] …and, after the admission verdicts as `callCtx` asks it,
            // a dotted dimension through a relationship path the dataset does
            // not declare is refused with the live faces' one answer, where the
            // evaluator, which joins nothing, grouped every row under one
            // `null` key.
            this.assertDimensionJoinsBacked(q, cube, previewed.allowedRelationships);
            // [#28558] …then a declared path to a column the related object
            // does not have, with the live faces' one answer.
            this.assertRelationshipColumnsExist(q, cube, previewed.allowedRelationships);
            // [#28555] …and last, any member read through a relationship path
            // at all: the evaluator reads the base object's drafted seed rows
            // and joins nothing, so a BACKED `account.name` grouped every row
            // under one `null` key (and a filter on one matched no row) where
            // the live strategies join it. See {@link assertPreviewJoinsNothing}.
            this.assertPreviewJoinsNothing(q, cube);
            // [#28977] …then the row filters (the `where`, then the
            // time-dimension windows), lowered once here and handed to the
            // evaluator: the ObjectQL strategy lowers both before the two doors
            // below, so an unrecognised `dateRange` beside a column asked twice
            // or a bucket over a text column is refused about the `dateRange`
            // on every face. The evaluator lowered them after both doors, and
            // answered the door's refusal.
            const previewCube = previewEvaluationCube(q, cube);
            const declaredType = (field: string) => this.sourceFieldMeta?.(dataset.object, field)?.type;
            const whereColumns = previewWhereColumns(q, cube);
            // [#36168] …with the declared value shape, so a scalar comparison
            // on a multi-valued or JSON-stored field is refused as the live
            // faces refuse it (`json-column-comparison-refusal.ts`), and
            // [#36190] the storing driver's answer, so a single-value media
            // column it keeps as JSON is refused in the live faces' words too.
            const declaredShape = (field: string) => {
              const meta = this.sourceFieldMeta?.(dataset.object, field);
              return typeof meta?.type === 'string' && meta.type !== ''
                ? { type: meta.type, multiple: meta.multiple === true }
                : undefined;
            };
            const storedJsonClass = (field: string) => {
              try {
                return this.jsonColumnFieldClass?.(dataset.object, field);
              } catch {
                return undefined;
              }
            };
            const rowFilters = lowerPreviewRowFilters(q, previewCube, declaredType, whereColumns, declaredShape, storedJsonClass);
            // …and a `where` the live faces' own lowering refuses is refused here
            // too, with that refusal, after this face's: every gate above reads
            // a `where` through that lowering, and one filter has one answer on
            // both faces.
            normalizeAnalyticsFilterTree(q, NO_DATETIME_COLUMNS);
            // [#28765, #28798] …and a selection asking one column for two
            // values under one name (raw beside its own bucket, or two buckets
            // of it), with the refusal the ObjectQL strategy gives both live
            // faces for the keys its direct path builds, where the evaluator
            // served both columns.
            assertDatasetGroupColumnsDistinct(
              aggregateObjectOf(cube),
              aggregateGroupKeys(q, cube),
              q,
              (member) => resolveCubeFieldName(cube, member, 'dimension'),
            );
            // [#28852] …and a date bucket over a field declared neither a date
            // nor a datetime, with the refusal the engine gives both live faces
            // for the same keys (after the column refusal above, as there),
            // where the evaluator served one `null` (or `1970`) group.
            // [#29304] A key of any form over a virtual (`formula`) field
            // first, as the engine judges it first: the evaluator served one
            // `null` group holding the total for a plain dimension over one.
            assertDatasetGroupTargetsStored(aggregateObjectOf(cube), aggregateGroupKeys(q, cube), declaredType);
            assertDatasetDateBucketsTemporal(aggregateObjectOf(cube), aggregateGroupKeys(q, cube), declaredType);
            return evaluateAnalyticsQueryOverRows(
              q,
              previewCube,
              seedRows!,
              declaredType,
              previewed.durations,
              // [#28691] …and each `where` member the live faces read from a
              // column spelled otherwise is read from that column.
              whereColumns,
              rowFilters,
            );
          },
        } as IAnalyticsService;
        const previewResult = await new DatasetExecutor(
          previewService, undefined, this.zeroDecimals(dataset, selection, context), this.notAddedReason,
        ).execute(previewed, bound.selection, context, { comparison: { isDateColumn } });
        // ADR-0021 result-column enrichment runs on this path too. Every key it
        // writes describes the dataset's OWN authored columns — a measure's
        // `label` / `format` / `currency` / `percentScale` / `builtinAggregate` /
        // `aggregate` and the `type` its aggregate really returns, plus a dimension column's
        // header `label` — all read off the dataset definition and
        // `sourceFieldMeta`, never off the rows. #16097: this early `return`
        // used to sit ~250 lines ahead of that block, so the same dataset in the
        // same widget described its columns differently depending only on
        // whether a pending seed draft existed — and preview is what an author
        // is looking at WHILE authoring the dataset, which is when column
        // metadata matters most.
        this.enrichResultColumns(previewResult, dataset, selection, context, options?.labelLocale);
        // ⛔ What stays skipped here, deliberately, is dimension VALUE label
        // resolution — turning a stored lookup id into the related record's
        // display name. Drafted seed rows reference lookups by NAME (the seed
        // convention), so the value already reads well and there is no id to
        // resolve. That reasoning is about ROW VALUES and only about them; it
        // never covered the COLUMN descriptors above, which come from the
        // authored measure and so are neither unnecessary nor unavailable here.
        return previewResult;
      }
    }

    // #3602 — every label lookup in this request (sort keys below, display
    // labels further down) reads the REFERENCED object, so bind that object's
    // own read scope to this request once, up front.
    const provider = this.readScopeProvider;
    const resolveScope = provider
      ? (targetObject: string) => provider(targetObject, context)
      : undefined;
    // #3680 — per-request label-fetch cache. A selection that sorts by a
    // lookup dimension resolves labels twice (pre-window sort keys, then
    // post-window display); the cache makes the display pass reuse the ids the
    // sort already fetched, so label-ordering costs ONE id→name read total.
    const labelDeps = this.labelResolver ? withLabelFetchCache(this.labelResolver) : undefined;
    // #3680 — hand the executor the sort-key label hook so an `order` on a
    // select/lookup dimension sorts by the label the user reads. Built over
    // the SAME capabilities (and read scope) as the display resolution below.
    // A relationship-path dimension (`account.owner_id`) labels from its
    // COLUMN's meta, on the object the path's last hop reaches — named by the
    // one hop resolver the query joins it with (`columnObjectOf`, over the
    // compiled cube's joins and the host's hop reference), so the object
    // labelled is the object read. Both label passes take it from here.
    const columnObjectOfField = (field: string) =>
      columnObjectOf(compiled.cube, dataset.object, field, this.hopReference);
    const orderLabels = labelDeps && dataset.dimensions?.length
      ? createOrderLabelResolver(
          dataset.object,
          dataset.dimensions
            .filter((d) => !!d.field)
            .map((d) => ({
              name: d.name,
              field: d.field as string,
              columnObject: columnObjectOfField(d.field as string),
            })),
          labelDeps,
          resolveScope,
          context,
          options?.labelLocale,
        )
      : undefined;

    // Graceful degradation: a dashboard/report widget whose backing object or
    // table is not present in this kernel (e.g. a platform dashboard like
    // System Overview that charts `sys_audit_log`, opened in an environment
    // that never mounted the audit object) must render as "no data" — NOT
    // crash the widget with a 500. Datasets were the one read surface that
    // hard-failed on a missing source.
    //
    // [#16019] That leniency now holds for a BARE error only. A fault an
    // in-repo driver raises declares `code` + `status` — typed reads since
    // #8931, the raw-SQL path the native-SQL strategy runs on since #16019 —
    // and the `hasDeclaredErrorEnvelope` re-throw below (#5717 defence B)
    // hands it to the door untouched, where it answers `500 DATABASE_ERROR`
    // on both strategies — for `driver-sql`, and for `driver-turso` embedded;
    // the remote transport's typed exits are undeclared and pre-date this card
    // (`RemoteTransport.aggregate` swallows a missing table into `[]` on its
    // own). The degrade is not re-judged here; the ruling that
    // drivers declare (and that a declared envelope is never re-read by its
    // wording) decides it. Producers that still reach the degrade: an
    // embedder's own `executeRawSql`, an out-of-repo driver throwing bare, the
    // framework's not-registered signals.
    //
    // #5033 — that leniency is scoped to the dataset's OWN source. Once the raw-SQL
    // bridge routes by object (`plugin.ts`), a dataset that JOINS across datasources
    // fails on the base object's datasource with the JOINED table missing. Reporting
    // that as "backing object … is unavailable" would be the misleading old shape
    // wearing a new cause: the base table is right there, and the widget would keep
    // rendering the confident `0` this issue is about. So triage by WHICH relation
    // the driver named, and let a cross-datasource dataset fail loudly.
    //
    // #5717 — and the leniency is scoped to errors NOBODY classified. The
    // triage below reads message text, so before it runs, an error that carries
    // an ADR-0112 envelope is re-thrown untouched: its producer already said
    // what it is, and a `DATASET_INVALID` / 400 turned into `{rows: []}` is the
    // #5033 symptom wearing the opposite disguise — the caller's own mistake
    // reported as "no data", with no exception, no 4xx, no 5xx, just a warn and
    // a confident empty chart. See {@link hasDeclaredErrorEnvelope}.
    let result: AnalyticsResult;
    // [#45463] Told by the executor which records each row's comparison counted.
    const comparison: ComparisonReadRequest = { isDateColumn };
    // [#46444] …and the bounds each balance number was read under.
    const balances: BalanceReadRequest = {};
    try {
      // [#20356] Through the call's own scope, never `this`: every query the
      // executor issues resolves `compiled`'s name to `compiled`, with no
      // registry write before, during or after admission.
      const scoped = this.scopedService(this.requestScope(bound.compiled, options?.rowRestriction));
      const executor = new DatasetExecutor(
        scoped, orderLabels, this.zeroDecimals(dataset, selection, context), this.notAddedReason,
      );
      result = await executor.execute(bound.compiled, bound.selection, context, { groupCount: options?.groupCount, comparison, balances });
    } catch (err) {
      // The producer answered the classification question — the route's
      // envelope reader serves it (4xx as itself; a declared 5xx relayed with
      // the producer's own code by the door's ③a arm, #11718 — no longer the
      // `ANALYTICS_QUERY_FAILED` path). Nothing here may re-judge it by wording.
      if (hasDeclaredErrorEnvelope(err)) throw err;
      if (isMissingSourceError(err)) {
        const missing = missingSourceRelation(err);
        const detail = String((err as Error)?.message ?? err);
        // A named relation that is NOT the dataset's own object is a joined table.
        // If that object IS registered in this kernel, it exists — just not on the
        // datasource this query ran against: a topology error, not an absence.
        // (`isRegisteredObject` absent / unable to answer ⇒ treat as registered,
        // the same "cannot answer, do not block" tiering it carries elsewhere;
        // here the honest report is the loud one, since the base table resolved.)
        const joined = missing && missing.toLowerCase() !== dataset.object.toLowerCase() ? missing : undefined;
        if (joined && (this.isRegisteredObject?.(joined) ?? true)) {
          const baseDs = this.getObjectDatasource?.(dataset.object);
          const joinedDs = this.getObjectDatasource?.(joined);
          const where = baseDs ? `datasource "${baseDs}"` : 'the default datasource';
          const joinedWhere = joinedDs ? `datasource "${joinedDs}"` : 'the default datasource';
          throw new Error(
            `[Analytics] dataset "${dataset.name}" cannot be executed as one statement: table "${joined}" ` +
            `is not on ${where}, which is where its base object "${dataset.object}" lives — ` +
            `"${joined}" is registered on ${joinedWhere}. A dataset JOIN cannot cross datasources. ` +
            `Fix it by binding both objects to the same datasource, or by dropping the cross-datasource ` +
            `relationship from the dataset's \`include\`/dimensions. (driver said: ${detail})`,
          );
        }
        this.logger.warn(
          `[Analytics] dataset "${dataset.name}" backing object "${dataset.object}" is unavailable ` +
          `(${detail}); returning an empty result instead of failing the widget`,
        );
        return { rows: [], fields: [], totals: [] };
      }
      throw err;
    }

    // Selected dimensions resolved against the dataset definition — shared by
    // drill metadata, label resolution, and dimension field-label enrichment.
    const selectedDims = this.selectedDimensions(dataset, selection);

    // ADR-0021 D2 — drill-through metadata. A host (dashboard/report) drills a
    // clicked bucket back to the underlying records, but it only knows the
    // dimension NAMES, and the label resolution below OVERWRITES the raw grouped
    // value in each row with its display label. So before that happens, snapshot
    // the raw grouped values into a PARALLEL array (aligned to `rows` by index —
    // the result rows are NOT mutated) and expose the dimension→field mapping so
    // the renderer can build an exact-match filter over the answer's `object`
    // (set by {@link queryDataset} on every answer, drillable or not).
    // Date buckets are excluded — a humanized bucket ("2026-06") can't be
    // exact-matched against the stored timestamp, so they are not drillable.
    const drillDims = selectedDims.filter((d) => !!d.field && d.type !== 'date');
    if (drillDims.length && result.rows.length) {
      result.dimensionFields = Object.fromEntries(
        drillDims.map((d) => [d.name, d.field as string]),
      );
      result.drillRawRows = result.rows.map((row) => {
        const raw: Record<string, unknown> = {};
        for (const d of drillDims) raw[d.name] = row[d.name];
        return raw;
      });
      // #3214 — the totals/subtotal rows (#1753) carry dimension values too and
      // go through the SAME label resolution below, so snapshot their raw
      // grouped values here in the same pre-label pass. Aligned to `result.totals`
      // by index; each grouping is restricted to the drillable dims it actually
      // groups by (the grand-total grouping `[]` keeps empty maps, so a subtotal
      // drill filters by the stored value while the grand total drills unfiltered).
      if (result.totals?.length) {
        result.drillRawTotals = result.totals.map((total) => {
          const groupingDims = drillDims.filter((d) => total.dimensions.includes(d.name));
          return total.rows.map((row) => {
            const raw: Record<string, unknown> = {};
            for (const d of groupingDims) raw[d.name] = row[d.name];
            return raw;
          });
        });
      }
    }

    // #1752 — date-range drill scope. A `dateGranularity` dimension groups a
    // SPAN of records into one bucket, so drilling it needs a half-open range
    // `[gte, lt)`, which the equality `drillRawRows` sidecar can't express
    // (that's exactly why date dims are excluded from `drillDims` above). Emit
    // a parallel range sidecar computed — via the shared inverse util so server
    // and client agree on boundaries — from the canonical bucket KEY, which is
    // still in `rows[i][dim]` here (this runs BEFORE label resolution rewrites
    // it to a display label).
    const rangeTz = selection.timezone ?? context?.timezone ?? 'UTC';
    // Per drillable date+granularity dim, decide how to serialize its bounds
    // (ADR-0053 temporal semantics):
    //   - `datetime` → the reference tz's MIDNIGHT INSTANT (ISO), because the
    //     bucket is defined on that tz's calendar (works under any tz, incl. DST);
    //   - `date` → `YYYY-MM-DD` calendar bounds, a tz-naive calendar day that is
    //     exact under ANY reference tz;
    //   - unknown field type → safe only under UTC (where the calendar day and
    //     its instant coincide); under a non-UTC tz we can't tell whether to
    //     shift, so the dim is omitted and the host drills a superset.
    // The bucket size to invert MUST be the one the query actually grouped by —
    // `selection.dateGranularity` overrides the dataset dimension's default
    // (#3588). Reading `d.dateGranularity` here meant a widget that bucketed by
    // quarter or year got its ranges computed from the dataset's month (or,
    // when the dataset declared none, dropped entirely) — so drilling a bucket
    // opened the wrong span, or the chart lost drill-through altogether.
    const instantOf = (field: string): boolean | undefined => {
      const ftype = this.sourceFieldMeta?.(dataset.object, field)?.type;
      if (ftype === 'datetime') return true;
      if (ftype === 'date' || rangeTz === 'UTC') return false;
      return undefined; // unknown field type under a non-UTC reference tz → omit (superset).
    };
    const rangeDims: Array<{ d: (typeof selectedDims)[number]; granularity: DateGranularityValue; instant: boolean }> = [];
    // A date that only a `timeDimensions` entry groups by splits the rows too.
    const splitBy = projectedDimensions({ measures: [], dimensions: selection.dimensions, timeDimensions: selection.timeDimensions });
    for (const name of splitBy) {
      const d = dataset.dimensions?.find((dim) => dim.name === name);
      if (!d?.field || d.type !== 'date') continue;
      const granularity = resolveDimensionGranularity(selection, d.name, d.dateGranularity);
      if (!granularity) continue;
      const instant = instantOf(d.field as string);
      if (instant !== undefined) rangeDims.push({ d, granularity, instant });
    }
    // #27074 — the WINDOW drill scope. A `timeDimensions[].dateRange` (a
    // report's picked period) filters the query whether or not its dimension
    // is grouped, so the drill must stay inside it too: the window rides
    // `drillRanges` as the `[gte, lt)` the query filtered by, lowered by the
    // query's own steps (`drill-window.ts`), never re-derived. Tokens resolve
    // as the executor resolves them, in the same serialisation as the buckets.
    const windowTokens = filterTokenContextFrom(context, new Date());
    type DrillWindow = { name: string; field: string; gte: string; lt: string };
    const windowOf = (name: string, dateRange: string | readonly unknown[]): DrillWindow | undefined => {
      const d = dataset.dimensions?.find((dim) => dim.name === name);
      const instant = d?.field ? instantOf(d.field) : undefined;
      if (!d?.field || instant === undefined) return undefined;
      const window = drillWindowBounds(resolveFilterTokens(dateRange, windowTokens), rangeTz, instant ? 'datetime' : 'date');
      return window && { name: d.name, field: d.field, ...window };
    };
    const windowed = (selection.timeDimensions ?? []).flatMap((td) => (td.dateRange == null ? [] : [{ name: td.dimension, dateRange: td.dateRange }]));
    const windowDims = windowed.map((w) => windowOf(w.name, w.dateRange)).filter((w): w is DrillWindow => !!w);
    const dayBound = (ymd: string, instant: boolean): string =>
      instant ? new Date(zonedDateStartToUtcMs(ymd, rangeTz)).toISOString() : ymd;
    const rangesOf = (row: Record<string, unknown>, windows: readonly DrillWindow[]) => {
      const ranges: Record<string, { field: string; gte: string; lt: string }> = {};
      for (const { d, granularity, instant } of rangeDims) {
        // A row in the empty bucket carries `null` here (#3839) and yields no
        // range, so that row simply gets no drill bound — the superset.
        const cal = bucketKeyToCalendarRange(row[d.name] as string | null, granularity);
        if (cal) {
          ranges[d.name] = { field: d.field as string, gte: dayBound(cal.start, instant), lt: dayBound(cal.end, instant) };
        }
      }
      // A window on a field a bucket above already bounds narrows that
      // entry: an edge bucket can be wider than the window, and a drill
      // filter keys by FIELD, so a second entry on it would replace the
      // bucket's bound rather than meet it. One field, one form, so the
      // bounds order as text. Any other window is an entry of its own.
      for (const w of windows) {
        const same = Object.values(ranges).filter((r) => r.field === w.field);
        if (same.length === 0) ranges[w.name] = { field: w.field, gte: w.gte, lt: w.lt };
        for (const r of same) {
          if (w.gte > r.gte) r.gte = w.gte;
          if (w.lt < r.lt) r.lt = w.lt;
        }
      }
      return ranges;
    };
    if ((rangeDims.length || windowDims.length) && result.rows.length) {
      result.drillRanges = result.rows.map((row) => rangesOf(row, windowDims));
    }
    // [#45463] The same bounds for the row's `__compare` numbers: the shifted
    // window in place of the current one, and the bucket the comparison counted
    // in place of the row's. Every window needs a range here: a host lists by
    // these INSTEAD of its own windows, so a missing one would list more
    // records than the number counted.
    const compared = comparison.outcome;
    if (compared && result.rows.length) {
      const windows = windowed.map((w) => windowOf(w.name, w.name === compared.dimension ? compared.dateRange : w.dateRange));
      const bucketed = rangeDims.some(({ d }) => d.name === compared.dimension);
      const grouped = splitBy.includes(compared.dimension);
      if (windows.every((w): w is DrillWindow => !!w) && bucketed === grouped) {
        result.compareDrillRanges = result.rows.map((row) => {
          const group = compared.groupOf(row);
          if (!group) return {};
          return rangesOf(group.bucket === undefined ? row : { ...row, [compared.dimension]: group.bucket }, windows);
        });
      }
    }

    // [#46444] A balance read everything up to one end of the period, so the
    // row's ranges above do not state its records; these do, per column.
    // A balance with no such range gets no `drillScopes` entry below either,
    // so a host offers no click on it.
    // [#46472] A balance per bucket has a range per line, and a total one of its own.
    const undrillable = new Set<string>();
    if (balances.reads && result.rows.length) {
      const rangesOfRows = (reads: BalanceReadRequest['reads'] = {}, rows: Record<string, unknown>[]) => {
        const rangeOf = Object.entries(reads).map(([column, read]) => {
          const field = dataset.dimensions.find((d) => d.name === read.dimension)?.field;
          const instant = field ? instantOf(field) : undefined;
          const answer = (bucket?: { start: string; end: string }) => {
            const bounds = field ? balanceDrillBounds(read, rangeTz, instant === undefined ? undefined : instant ? 'datetime' : 'date', bucket) : undefined;
            if (!field || !bounds) return undefined;
            const { dated, lt } = bounds;
            return lt !== undefined ? { [read.dimension]: { field, lt } } : dated ? { [read.dimension]: { field } } : {};
          };
          const { buckets } = read;
          if (!buckets) {
            const whole = answer();
            return [column, () => whole] as const;
          }
          const byKey = new Map<unknown, ReturnType<typeof answer>>();
          return [column, (row: Record<string, unknown>) => {
            const key = buckets.keyOf(row);
            if (!byKey.has(key)) {
              const span = bucketKeyToCalendarRange(key as string | null, buckets.granularity);
              byKey.set(key, span ? answer(span) : undefined);
            }
            return byKey.get(key);
          }] as const;
        });
        return rows.map((row) => Object.fromEntries(rangeOf.flatMap(([column, of]) => {
          const range = of(row);
          return range ? [[column, range]] : [];
        })));
      };
      const ranges = rangesOfRows(balances.reads, result.rows);
      for (const column of Object.keys(balances.reads)) if (!ranges.some((row) => column in row)) undrillable.add(column);
      result.balanceDrillRanges = ranges;
      if (result.totals && balances.totals) {
        result.balanceDrillTotals = result.totals.map((total, i) => rangesOfRows(balances.totals![i]?.reads, total.rows));
      }
    }

    // [#30526] The MEASURE drill scope: what each number counted beyond the
    // bucket and the widget filter (the dataset's and the measure's own
    // filters, and the aggregated column holding a value), which the host
    // cannot read anywhere else. From the token-resolved filters BEFORE the
    // field binding above, whose minted member names no record list knows.
    // See `drill-scope.ts` for what is left out and why.
    if (result.rows.length) {
      const scoped = resolved.compiled;
      result.drillScopes = measureDrillScopes({
        measures: (selection.measures ?? []).filter((m) => !undrillable.has(m)),
        filter: scoped.filter,
        measureFilterOf: (m) => scopedMeasureFilter(scoped, m, scoped.cube.name),
        sourceOf: (m) => datasetMeasureSource(scoped, m),
        nestPaths: (leg) => nestRelationshipPaths(leg, scoped.cube, dataset.object, this.hopReference),
      });
    }

    // ADR-0021 — resolve grouped dimension values to human display labels
    // (select option label, lookup related-record name). Charts render the
    // dimension key verbatim, so this is the single place that turns a stored
    // value / FK id into the text a user expects to read.
    if (labelDeps && selectedDims.length) {
      // Same single-source rule as the drill ranges above: a date bucket must be
      // LABELLED with the granularity it was actually grouped by (#3588).
      // Formatting a `year` bucket with the dataset's `month` default rendered
      // it as "1970-01" — the year key re-parsed as an epoch millisecond count.
      const dims = selectedDims
        .filter((d) => !!d.field)
        .map((d) => ({
          name: d.name,
          field: d.field,
          columnObject: columnObjectOfField(d.field),
          type: d.type,
          dateGranularity: resolveDimensionGranularity(selection, d.name, d.dateGranularity),
        }));
      if (dims.length) {
        // `resolveScope` (hoisted above) binds the referenced object's read
        // scope to THIS request so the label lookup (a per-record read of the
        // related object) cannot surface a record the referenced object's RLS
        // would hide (#3602). `labelDeps` is the per-request cache over the
        // configured resolver, so ids the sort-key pass (#3680) already fetched
        // are not fetched again here.
        try {
          // `context` rides alongside `resolveScope` — the label lookup's SECOND
          // belt. `resolveScope` is this layer's own predicate; the context lets
          // the engine's middleware scope the same per-record read itself.
          await resolveDimensionLabels(dataset.object, dims, result.rows, labelDeps, resolveScope, context, options?.labelLocale);
          // Totals rows (#1753) carry dimension values too (a row subtotal is
          // keyed by its row bucket) — resolve each grouping's own subset.
          for (const total of result.totals ?? []) {
            const subset = dims.filter((d) => total.dimensions.includes(d.name));
            if (subset.length) {
              await resolveDimensionLabels(dataset.object, subset, total.rows, labelDeps, resolveScope, context, options?.labelLocale);
            }
          }
        } catch (e) {
          this.logger?.warn?.(`[Analytics] dimension label resolution failed for "${dataset.name}": ${String((e as Error)?.message ?? e)}`);
        }
      }
    }

    const mayTell = mayTellOfField(
      (path) => fieldsOfColumnSql(compiled.cube, dataset.object, path, 'predicate', this.hopReference),
      [this.readableFieldsProvider, this.queryableFieldsProvider],
      context,
      this.logger,
    );
    if (labelDeps && options?.filterOptionLabels) {
      await answerFilterOptionLabels(options.filterOptionLabels, dataset.object, columnObjectOfField, labelDeps, mayTell, this.logger);
    }
    if (labelDeps && options?.notAnOption) {
      const columns = { baseObject: dataset.object, dimensions: dataset.dimensions, columnObjectOfField };
      await answerNotAnOption(options.notAnOption, columns, labelDeps, mayTell, this.logger);
      // [#47764] …and those that are the id of no record the caller can read.
      await answerReferenceValues(options.notAnOption, columns, labelDeps, resolveScope, context, mayTell, this.logger);
    }

    this.enrichResultColumns(result, dataset, selection, context, options?.labelLocale);
    return result;
  }

  /**
   * The dataset dimensions this selection GROUPED THE GRID BY, resolved against
   * the dataset definition. Shared by drill metadata, row-value label
   * resolution and — through {@link enrichResultColumns} — the dimension column
   * headers, so all three answer "which dimensions" the same way.
   */
  private selectedDimensions(dataset: Dataset, selection: DatasetSelection) {
    return (selection.dimensions ?? [])
      .map((name) => dataset.dimensions?.find((d) => d.name === name))
      .filter((d): d is NonNullable<typeof d> => !!d);
  }

  /**
   * The currency chain of one measure column, whose rules the comment above its
   * call in {@link enrichResultColumns} states: `currency`, one code for the
   * column, or `currencyField`, the selected dimension that holds each row's
   * code. Neither for a measure that is not money. `organization` marks an
   * amount with no currency of its own, which is in the organization's default
   * one, whether or not the request carries it.
   */
  private measureCurrency(
    m: DatasetMeasure,
    dataset: Dataset,
    selection: DatasetSelection,
    currencies: ReturnType<typeof measureCurrencyResolver>,
    context: ExecutionContext | undefined,
  ): { currency?: string; currencyField?: string; organization?: true } {
    const declared = (m as { currency?: string }).currency;
    const meta = m.field ? this.sourceFieldMeta?.(dataset.object, m.field) : undefined;
    const amount = AMOUNT_AGGREGATES.has(m.aggregate ?? '');
    if (meta?.currencyField !== undefined) {
      const column = amount
        ? this.selectedDimensions(dataset, selection).find((d) => d.field === meta.currencyField)?.name
        : undefined;
      return { currencyField: column };
    }
    const derivedCode = m.derived ? currencies.fixedCodeOf(m) : undefined;
    const monetary = !!declared || (amount && amountCurrencyOf(meta) !== undefined)
      || derivedCode !== undefined || currencies.inTenantCurrency(m);
    if (!monetary) return {};
    const own = declared ?? meta?.defaultCurrency ?? derivedCode;
    return own !== undefined ? { currency: own } : { currency: context?.currency, organization: true };
  }

  /**
   * [#47750] The selected measures that are amounts in the organization's
   * default currency, by name: the ones whose result column carries no
   * `currency` when the organization has set none. `query_dataset` asks, so
   * that it can say so; the column alone cannot tell such an amount from a
   * number that is no money.
   */
  measuresInOrganizationCurrency(dataset: Dataset, selection: DatasetSelection): string[] {
    const currencies = measureCurrencyResolver(dataset, this.declaredCurrency);
    return (dataset.measures ?? [])
      .filter((m) => selection.measures.includes(m.name)
        && this.measureCurrency(m, dataset, selection, currencies, undefined).organization === true)
      .map((m) => m.name);
  }

  /** The decimal places each measure is zero at (`zero-rows.ts`), for a selection that leaves zero rows out. */
  private zeroDecimals(
    dataset: Dataset,
    selection: DatasetSelection,
    context: ExecutionContext | undefined,
  ): ZeroDecimals | undefined {
    if (!selection.hideZeroRowsBy) return undefined;
    const currencies = measureCurrencyResolver(dataset, this.declaredCurrency);
    return zeroDecimalsFor(dataset.measures, {
      scaleOf: (field) => this.sourceFieldMeta?.(dataset.object, field)?.scale,
      currencyOf: (m) => this.measureCurrency(m, dataset, selection, currencies, context),
    });
  }

  /**
   * ADR-0021 — describe the result's COLUMNS from the dataset's own authored
   * definition: a measure's `label` / `format` / `polarity` / `currency` / `percentScale` /
   * `builtinAggregate` / `aggregate` and the `type` its aggregate really
   * returns, then a dimension column's header `label`.
   *
   * **Every key here is read off the DATASET** (the authored measure or
   * dimension) **and `sourceFieldMeta`** (the source object's declared field
   * metadata). Not one is read off `result.rows`. That is what makes this one
   * seam serve both paths that produce a dataset response — the live engine
   * query and the ADR-0037 P3 draft-data preview — and it is why #16097 was a
   * defect rather than a deliberate omission: the preview branch returns ~250
   * lines before this ran, so a response over drafted seed rows carried none of
   * these keys and a renderer fell back to humanizing the raw measure name and
   * guessing a percent scale from magnitude — the exact failures #5537,
   * objectui#3136 and #14492 each closed on the live path.
   *
   * Extracted rather than copied onto the second path, for the reason the
   * `type` correction below already gives for living here at all: this is ONE
   * rule holding both halves of the question, and a per-path copy would be two
   * implementations of it, free to drift.
   *
   * ⛔ Not here, and deliberately: dimension VALUE label resolution
   * ({@link resolveDimensionLabels}), which rewrites the grouped value in each
   * ROW. That reads the rows, it is the one enrichment a seed-draft row set can
   * make unnecessary, and the preview path skips it on purpose — see the note
   * at that early return.
   */
  private enrichResultColumns(
    result: AnalyticsResult,
    dataset: Dataset,
    selection: DatasetSelection,
    context: ExecutionContext | undefined,
    labelLocale: string | undefined,
  ): void {
    // [#6761] The audience's language for THIS request, and the only locale
    // either field-label enrichment site below is entitled to use.
    //
    // `ExecutionContext.locale` is the BCP-47 tag `resolveExecutionContext`
    // resolves per request — the caller's `Accept-Language` when it expressed a
    // preference, else the workspace `localization` setting, unless the caller
    // of `queryDataset` named another (`labelLocale`, #47780). It is the same
    // context field the currency chain a few lines down already reads, so both
    // display decisions in this response answer to one request identity.
    //
    // `undefined` (no context, or an anonymous request that skips localization)
    // is passed through deliberately rather than defaulted here: the shared
    // resolver documents nullish as "no locale known" and answers `en`, the
    // platform's source language. Choosing a different default in this file
    // would be this service disagreeing with the renderer about the same map.
    const requestLocale = labelLocale ?? context?.locale;

    // ADR-0021 — enrich measure columns with their display `label` + `format`
    // so presentations show "Tasks" / "$616,000" instead of the raw measure
    // name "task_count" / "616000". Carried on the result fields; the renderer
    // applies the format (it can't be baked into the numeric row value).
    //
    // [#6761] The label is resolved through the shared `I18nLabel → string`
    // resolver, so BOTH authorized forms reach the wire: a plain string, and the
    // inline locale map `I18nLabelSchema` has authorized since #5728. The old
    // `typeof m.label === 'string'` test dropped the map silently — a dataset
    // written the way the schema documents shipped a column with no header at
    // all. The wire type is unchanged (`fields[].label?: string`, both ends):
    // this resolves TO a string rather than widening the contract.
    if (result.fields?.length && dataset.measures?.length) {
      const measureByName = new Map(dataset.measures.map((m) => [m.name, m]));
      const currencies = measureCurrencyResolver(dataset, this.declaredCurrency);
      for (const f of result.fields) {
        const m = measureByName.get(f.name) ?? measureByName.get(f.name.replace(/__compare$/, ''));
        if (!m) continue;
        // `undefined` from the resolver means "nothing was picked" — an absent
        // label, or a map with no usable entry. Nothing is written in that case:
        // this enrichment describes columns, it never invents a header.
        if (f.label == null) {
          const label = resolveI18nLabel(m.label, requestLocale);
          if (label !== undefined) f.label = label;
        }
        // #14492 — the built-in aggregate discriminator. A measure that declares
        // an `aggregate` and NO `label` has nothing but the aggregate to be named
        // by: whatever header a renderer draws for it is the server's built-in
        // default, not an author's text, so the column says WHICH aggregate that
        // is and an i18n-aware renderer may substitute its own localized name
        // (objectui keys `report.aggregate.*` on it — objectui#7258).
        // Judged on the AUTHORED key, never on the resolved string: an inline
        // locale map with no entry for `requestLocale` resolves to nothing above,
        // yet it IS an author's label and must never be re-labelled — so the
        // test is `m.label == null`, not `f.label == null`. A derived measure
        // carries no aggregate and gets nothing; an authored label ("Tasks")
        // keeps its text and gets nothing. The other spelling that would work
        // here — a heuristic on the label TEXT ("Count") — was refused on
        // #14492: it would catch an author who really named a field `Count`,
        // and break the moment the default is spelled in another language.
        if (f.builtinAggregate == null && m.label == null && m.aggregate) f.builtinAggregate = m.aggregate;
        // The aggregate itself, stated whatever the header says. The
        // discriminator above answers only "is this header the server's
        // default?", so a LABELLED `count` ("Tasks") reached the wire as a bare
        // `type: 'number'` and a chart could not tell it from a `sum`: it drew
        // 0.75 / 1.5 / 2.25 ticks on a count axis. Read off the authored
        // measure like every other key here, so the live and preview paths
        // agree by construction. ⛔ Not on a derived measure: the compiler
        // ignores a `derived` measure's stray `aggregate` and computes it from
        // its `of` measures, so that `aggregate` describes nothing on the wire.
        if (f.aggregate == null && !m.derived && m.aggregate) f.aggregate = m.aggregate;
        if (f.format == null && m.format) f.format = m.format;
        // [#26602] The measure's polarity, relayed as declared, so a renderer
        // colours the period-over-period delta by which direction is good news.
        // The `__compare` column gets it too (it is the same measure over the
        // shifted window). Undeclared stays absent: nothing here guesses one
        // from the measure's name or unit.
        if (f.polarity == null && m.polarity) f.polarity = m.polarity;
        // Currency chain. A MONETARY measure resolves its display currency
        // from: explicit measure `currency` → the source field's FIXED
        // currency (`sourceFieldMeta().defaultCurrency`, relayed only under
        // `currencyMode: 'fixed'` — #20091) → tenant default (`ctx.currency`).
        // A measure is monetary if it declares a currency OR takes an amount
        // aggregate (`AMOUNT_AGGREGATES`) over a field that is money in one
        // currency (`amountCurrencyOf`): a `currency` field, or a `summary`
        // declaring `currencyMode: 'dynamic'` (the tenant's) or `'fixed'` (its
        // code). Non-monetary measures (a count, over an amount field too, an
        // avg of a plain number, a summary declaring no currency) never
        // receive a currency code.
        //
        // [ADR-0144 D2] A `record`-mode amount has one currency per ROW, held
        // in its code field, so no single code describes the column and no
        // step of the chain is asked. The column names, by `currencyField`,
        // the selected dimension that groups by that code field: each row's
        // currency is that row's value of it. Read off the dataset and the
        // declaration like every key here, never off the rows. The cube door
        // has already refused an amount aggregate that drops the grouping; a
        // column left without the dimension gets neither key, rather than a
        // label that is wrong for every other row. A `count` over the amount
        // reads no amount, so it gets neither key either, grouped or not.
        //
        // [#28049] A derived measure has no field to lend a code. Its column
        // takes the one `fixed` code its operands resolve to (a `sum` /
        // `difference` over amounts in one `fixed` code), read off the compile
        // guard's own resolution, so the column says what compile judged.
        //
        // A `sum` / `difference` whose operands are ALL amounts in the
        // tenant's currency (or such derived measures) is an amount in it too,
        // so it is monetary and takes the chain's tenant step, as a plain sum
        // of one of them does (seat ruling record 7000265215, item 2;
        // `inTenantCurrency`). Any other derived measure (a `ratio`, a
        // `product`, operands mixing the tenant's currency with a code, a
        // record's currency or a `count`) is monetary only by its own
        // `currency`, as before.
        const fc = f as { currency?: string; currencyField?: string };
        const meta = m.field ? this.sourceFieldMeta?.(dataset.object, m.field) : undefined;
        const money = this.measureCurrency(m, dataset, selection, currencies, context);
        if (fc.currencyField == null && money.currencyField !== undefined) fc.currencyField = money.currencyField;
        if (fc.currency == null && money.currency) fc.currency = money.currency;
        // Percent scale chain (objectui#3136) — the currency chain's sibling.
        // A `%` format says how to PRINT a number, not what scale it is on, and
        // the two readings collide at exactly 1 ("100%" vs "1%"). Both answers
        // are in metadata, so answer here instead of leaving the renderer to
        // guess from the value's magnitude: a `ratio` is a 0–1 fraction by
        // definition, and any aggregate of a `percent` field (avg/min/max —
        // sum is already rejected as incoherent) keeps that field's own scale.
        if (f.percentScale == null) {
          f.percentScale = m.derived?.op === 'ratio' ? 'fraction' : percentScaleOf(meta);
        }
        // [#15768] The column's TYPE, which until now every producer of this
        // shape minted as a flat `'number'` for every measure — so a `min`/`max`
        // over a `date`/`datetime`/`time` field described an ISO instant as a
        // number, in the same line that carried the instant. `measureResultType`
        // owns the enumerated verdict per `AggregationFunction` member and
        // answers `undefined` for every column it has nothing to say about, so
        // the producer's own value stands unless the rule actively corrects it.
        //
        // Corrected HERE rather than in the four producers for the reason the
        // display chains above are: this is the one seam every path to
        // `POST /analytics/dataset/query` passes through — the route relays this
        // method's return verbatim (`res.json(result)`) — and it is the only one
        // holding both halves of the question, the AUTHORED measure (`aggregate`
        // + `field`) and the source field's declared type. A per-producer copy
        // would be four implementations of one rule, free to drift.
        //
        // [#17560] The rule asks `AGGREGATE_FIELD_TYPE_COMPATIBILITY` whether
        // the pair is accepted at all before it answers, so this seam cannot
        // describe a pair the compile door refuses. Its former third input (a
        // formula field's declared `returnType`, #16236) went with the `formula`
        // branch the same ruling retired.
        const resultType = measureResultType(m.aggregate, meta?.type);
        if (resultType) f.type = resultType;
      }
    }

    // Enrich DIMENSION columns with their display `label` too, so a grouped
    // table header reads "Status" instead of the raw field name "status". The
    // measure-only enrichment above left dimension headers bare (the renderer
    // then fell back to the raw dimension name).
    //
    // This ENRICHES existing entries and deliberately mints none: whether a
    // column exists at all is the query layer's answer, and inventing one here
    // would describe a column the rows may not carry. #5537 was that gap read
    // from the wrong end — a selection whose base measures were ALL
    // filter-scoped ran no primary query, so `DatasetExecutor.runMeasurePass`
    // assembled a grid with dimension columns in every row and no dimension
    // entry in `fields` for this pass to enrich. Fixed where the grid is
    // assembled (see that method's #5537 note), which is also the only place
    // that knows what the active strategy actually projected.
    //
    // #5688 — the set to describe FROM is wider than `selection.dimensions`. A
    // `timeDimensions` entry that resolves a granularity is GROUPED BY, so it is
    // a result column even when the caller never listed it under `dimensions`
    // (#4033's `projectedDimensions`) — and reading `selection.dimensions` alone
    // left exactly that column carrying a `type` and no `label`, the blind spot
    // #5537's PR pinned as a control case. Widening the LOOKUP is not the same
    // as widening the projection: the loop still enriches only entries
    // `result.fields` already carries, so an entry that stays a pure window
    // contributes no column and receives no descriptor.
    //
    // Kept out of the SELECTED set deliberately, which is why the widening
    // happens here and not in {@link selectedDimensions}. Drill metadata and
    // row-value label resolution (both in `queryDataset`) answer a different
    // question — which dimensions the caller GROUPED THE GRID BY — and widening
    // those would change row values, not table headers. The drill RANGES do
    // count such a date, by `projectedDimensions` of their own.
    const describableDims = [...this.selectedDimensions(dataset, selection)];
    for (const t of selection.timeDimensions ?? []) {
      if (describableDims.some((d) => d.name === t.dimension)) continue;
      const d = dataset.dimensions?.find((x) => x.name === t.dimension);
      if (d) describableDims.push(d);
    }
    if (result.fields?.length && describableDims.length) {
      const dimByName = new Map(describableDims.map((d) => [d.name, d]));
      const dimByField = new Map(describableDims.filter((d) => !!d.field).map((d) => [d.field as string, d]));
      const measureNames = new Set((dataset.measures ?? []).map((m) => m.name));
      for (const f of result.fields) {
        // Result fields may be keyed by the dataset dimension NAME or the
        // underlying cube FIELD depending on strategy — match either.
        const d = dimByName.get(f.name) ?? dimByField.get(f.name);
        if (!d) continue;
        // [#6761] Same resolver, same locale, same "write nothing on a miss"
        // rule as the measure enrichment above.
        if (f.label == null) {
          const label = resolveI18nLabel(d.label, requestLocale);
          if (label !== undefined) f.label = label;
        }
        // The null bucket's display name (`DatasetDimension.nullLabel`), read
        // whether or not the header was already set, and never onto a measure
        // column whose name happens to match a dimension's field. Written only
        // when declared and resolvable, so an answer over a dimension without
        // one is byte-identical to before.
        if (f.nullLabel == null && !measureNames.has(f.name.replace(/__compare$/, ''))) {
          const nullLabel = resolveI18nLabel(d.nullLabel, requestLocale);
          if (nullLabel !== undefined) f.nullLabel = nullLabel;
        }
      }
    }
  }

  /**
   * Get cube metadata for discovery.
   *
   * Only cubes the analytics API exposes are listed: a cube declared
   * `public: false` is omitted, and asking for it by name answers `[]` — the
   * same answer as a name no cube has (`cube-visibility.ts`).
   *
   * `description` (cube, measure, dimension) and a measure's `format` are the
   * registered definition's own values, copied when declared and left off when
   * not — never filled in. An authored cube carries what its author wrote; a
   * compiled dataset's cube carries the `format` the dataset compiler copies
   * from each dataset measure, and no `description`, because the compiler
   * writes none.
   */
  /** [#35525] Whether `cube`'s own read set ({@link cubeObjects}) holds an object of a disabled package. */
  private readsObjectOfDisabledPackage(cube: Cube): boolean {
    const disabled = this.isObjectPackageDisabled;
    if (!disabled) return false;
    for (const object of this.cubeObjects(cube)) if (disabled(object) === true) return true;
    return false;
  }

  async getMeta(cubeName?: string): Promise<CubeMeta[]> {
    const cubes = (cubeName
      ? [this.cubeRegistry.get(cubeName)].filter(Boolean) as Cube[]
      : this.cubeRegistry.getAll()
    ).filter(isCubePublic)
      // [#35525] A cube whose base object or declared join belongs to a
      // disabled package is left out, as the metadata listing leaves the
      // object out: every query of it answers `404 OBJECT_PACKAGE_DISABLED`
      // until the package is re-enabled, and it is listed again then (nothing
      // is cached). By name it answers as a hidden cube does: nothing.
      .filter((cube) => !this.readsObjectOfDisabledPackage(cube));

    return cubes.map(cube => ({
      name: cube.name,
      title: cube.title,
      ...(cube.description === undefined ? {} : { description: cube.description }),
      measures: [
        ...Object.entries(cube.measures).map(([key, measure]) => ({
          name: `${cube.name}.${key}`,
          type: measure.type,
          title: measure.label,
          ...(measure.description === undefined ? {} : { description: measure.description }),
          ...(measure.format === undefined ? {} : { format: measure.format }),
        })),
        // [#25778] A registered dataset's duration measures are absent from
        // `cube.measures` (fail-closed) yet answer on the cube door, so the
        // discovery surface lists them from the compiled dataset of THIS cube.
        ...Object.entries(this.compiledDatasetOf(cube)?.durations ?? {}).map(([key, duration]) => ({
          name: `${cube.name}.${key}`,
          type: duration.aggregate,
          title: duration.label ?? key,
          ...(duration.format === undefined ? {} : { format: duration.format }),
        })),
      ],
      dimensions: Object.entries(cube.dimensions).map(([key, dimension]) => ({
        name: `${cube.name}.${key}`,
        type: dimension.type,
        title: dimension.label,
        ...(dimension.description === undefined ? {} : { description: dimension.description }),
      })),
    }));
  }

  /**
   * Generate SQL for a query without executing it (dry-run).
   */
  async generateSql(queryInput: AnalyticsQuery, context?: ExecutionContext): Promise<{ sql: string; params: unknown[] }> {
    // [#47076] As in {@link query}.
    assertDateRangesInOrder(queryInput?.timeDimensions);
    return this.generateSqlIn(queryInput, context).catch((e: unknown) => this.discloseWithheldField(e, context));
  }

  /** The body of {@link generateSql}; the public method judges a withheld field's refusal sentence. */
  private async generateSqlIn(askedQuery: AnalyticsQuery, context?: ExecutionContext): Promise<{ sql: string; params: unknown[] }> {
    const queryInput = inContextZone(askedQuery, context);
    // Same refusal as `queryIn`: no cube named, no statement compiled.
    if (!queryInput.cube) {
      throw cubeNameRequiredError(queryInput.cube);
    }
    // Same gate as `query()`: the dry-run door must not hand out the
    // statement — the cube's measures, raw SQL included — of a hidden cube.
    this.assertCubePublic(queryInput.cube, this.sharedScope);

    // [#12230] Same token seam as `query()` — the dry-run door must show the
    // statement that would actually run (a resolved user id in the params, or
    // the same `FILTER_TOKEN_*` refusal), never a literal `{current_user_id}`
    // the real execution would not bind.
    const tokenCtx = filterTokenContextFrom(context, new Date());

    // [#20381] Same request scope as `query()`: nothing minted here reaches the
    // shared registry, admitted or refused.
    const scope = this.requestScope();
    // Same generic-exit gate as `query()`, before any cube is inferred: the
    // dry-run door must not compile a statement over an object the data door
    // does not expose.
    this.assertQueryObjectsExposed(this.namedCubeObjects(queryInput.cube, scope));
    // …and the same declared default bucket, so the dry run shows the
    // statement `query()` would run rather than an unbucketed one.
    const query = withDeclaredGranularityDefaults(
      this.resolveQueryTokens(queryInput, tokenCtx),
      scope.getCube(queryInput.cube),
    );
    // [#21156] Same member-shape gate as `query()`: the dry-run door must not
    // compile a caller-named non-column member into the statement it hands back
    // either. Pre-inference cube captured before `ensureCube`.
    const authorCube = scope.getCube(query.cube!);
    // The read admission first, as `query()` asks it.
    const admitted = await this.assertNamedObjectsAdmitted(query, scope, context);
    this.ensureCube(query, scope);
    this.assertCallerMembersResolvable(query, authorCube, context, scope);
    assertBalanceApplied(query, scope.getCompiledDataset(query.cube!)?.balances);
    assertReverseSignApplied(query, scope.getCompiledDataset(query.cube!)?.reversedSigns);
    const ctx = await this.callCtx(query, context, tokenCtx, scope, admitted);
    const strategy = this.resolveStrategy(query, ctx);
    this.assertDurationMeasuresServed(query, scope, strategy);
    this.logger.debug(`[Analytics] generateSql on cube "${query.cube}" → ${strategy.name}`);

    return strategy.generateSql(query, ctx);
  }

  // ── Internal ─────────────────────────────────────────────────────

  /** The compiled dataset a registered cube came from, or nothing when another cube took the name. */
  private compiledDatasetOf(cube: Cube): CompiledDataset | undefined {
    const compiled = this.datasetRegistry.get(cube.name);
    return compiled?.cube === cube ? compiled : undefined;
  }

  /**
   * [#25778] Refuse a dataset duration measure the chosen strategy does not
   * serve — `INVALID_FIELD` / 400, naming the measure, before anything runs.
   *
   * A duration measure reads two columns of a row, and only the native-SQL
   * strategy computes it (`duration-measure-sql.ts`): the engine's aggregate
   * contract names one column per aggregation, so the ObjectQL strategy has
   * nothing to hand the engine for it. The native strategy declines a query it
   * cannot compile as one statement on a SQL dialect it names — a time
   * dimension bucketed by granularity, a field-to-field comparison, an object
   * an engine middleware or an external datasource serves, a datasource that
   * is not SQL — and such a query lands here. The measure is absent from the
   * cube, so the strategy that did land would refuse it as unknown, in words
   * that name nothing the author can change; this names the measure and why.
   */
  private assertDurationMeasuresServed(query: AnalyticsQuery, scope: CubeScope, strategy: AnalyticsStrategy): void {
    if (strategy instanceof NativeSQLStrategy) return;
    const durations = scope.getCompiledDataset(query.cube!)?.durations;
    const measure = (query.measures ?? []).find((m) => durationMeasureIn(durations, m, query.cube));
    if (measure === undefined) return;
    throw invalidMemberError(
      `Measure "${measure}" of dataset "${query.cube}" is a duration, the time between two datetime fields ` +
        `of one record, and it is computed only by a query that compiles to one SQL statement on a SQLite, ` +
        `PostgreSQL or MySQL datasource. This query does not: a time dimension bucketed by granularity, a ` +
        `field-to-field comparison, or an object served through engine middleware, an external datasource ` +
        `or a non-SQL driver routes it to ${strategy.name}, which has no duration. Query the measure without ` +
        `the granularity bucket or the field comparison.`,
      { member: measure, param: 'measures', cube: query.cube! },
    );
  }

  /**
   * Refuse a query against a cube declared `public: false` with the SAME
   * refusal an unknown name gets — `cubeNotFoundError`, byte for byte
   * (`cube-visibility.ts` says why).
   * A name with no registered cube passes: it is the ad-hoc path's to infer or
   * refuse (`assertInferableCube`), and every cube that path mints is visible.
   *
   * The name is resolved through `scope` — the scope the rest of the call
   * resolves it through — never the shared registry directly, so the gate and
   * the query can never be asking about two different cubes.
   */
  private assertCubePublic(name: string, scope: CubeScope): void {
    const cube = scope.getCube(name);
    if (cube && !isCubePublic(cube)) throw cubeNotFoundError(name);
  }

  /**
   * Ensure a cube exists for the given query and that it knows about every
   * measure referenced by the query.
   *
   * - If no cube is registered for `query.cube`, infer a minimal cube from
   *   the query so downstream strategies (which assume `cube.sql` exists)
   *   don't crash.
   * - If a cube exists but the query references measures that aren't in
   *   `cube.measures` (e.g. `amount_sum`, `amount_avg` emitted by dashboard
   *   widget translators), inject suffix-inferred Metric entries so the
   *   strategies pick the right aggregation function and field.
   *
   * It is also where the three SOURCE-FIELD gates run, on every path out of this
   * method and always BEFORE the (possibly augmented) cube is registered:
   * {@link assertMeasureFields} (#4437), {@link assertDimensionFields} (#5520)
   * and {@link assertWhereFields} (#5669) — one per request key that can carry a
   * field name. All three answer the same question — does the object actually
   * have the column this member resolves to — and all three must answer it here,
   * because from the strategy onwards the answer is the driver's `no such
   * column`.
   *
   * They run in request-key order (measures → dimensions/timeDimensions →
   * where), so a query that gets several wrong is answered about one at a time,
   * naming a real mistake either way.
   *
   * [#20807] One more door runs between the dimension gate and the `where`
   * gate, on the same paths: {@link assertDimensionsGroupScalarColumns}, which
   * refuses a grouped dimension whose column EXISTS but is declared
   * structured JSON — a question about the column's type, not its existence,
   * and so asked after it.
   *
   * [#20356] "Registered" means registered in `scope`: the cube is read from it
   * and what this method mints is recorded in it — the call's own request
   * scope, on every door, so nothing minted here reaches the shared registry
   * (#20381: an inferred cube included, whatever the admission answers).
   */
  private ensureCube(query: AnalyticsQuery, scope: CubeScope): void {
    const name = query.cube!;
    let cube = scope.getCube(name);
    const datasetDoor = scope.datasetDoor === true;

    if (!cube) {
      // [#3867] Auto-inference below sets `cube.sql = name`, so from here on
      // the queried string IS a physical table name. Both doors have verified
      // that it names a registered object ({@link assertNamedObjectsAdmitted})
      // before they reach here.
      cube = this.inferCubeFromQuery(query);
      // [#4437] Validate the inferred measures' SOURCE FIELDS before the cube
      // is registered — a rejected query must leave no trace in the registry
      // (same rule the #3867 gate above keeps), or a retry would find a
      // "registered" cube carrying the bogus measure and sail straight to SQL.
      this.assertMeasureFields(query, cube, Object.keys(cube.measures), datasetDoor);
      // [#5520] …and the dimensions', for exactly the same reason. On this path
      // `cube.dimensions` was minted from the query moments ago, so the bogus
      // spelling is in there — which is why the suggestion list is computed by
      // subtraction inside the gate rather than echoed verbatim.
      this.assertDimensionFields(query, cube, Object.keys(cube.dimensions), datasetDoor);
      // [#20807] …and a grouped dimension's column must not be structured JSON.
      this.assertDimensionsGroupScalarColumns(query, cube);
      // [#21044] …and a measure's aggregate must be one the aggregate ×
      // field-type table accepts for its column's declared type.
      this.assertMeasureFieldTypes(query, cube);
      // [ADR-0144 D6] …and an amount aggregate over a record-currency field
      // must group by its code field: this ad-hoc exit is the one
      // `ObjectStackDataSource.aggregate()` reaches (`${field}_${fn}`).
      this.assertRecordCurrencyGrouped(query, cube);
      // [ADR-0158 U7 R1] …and a quantity aggregate over a record-unit field
      // must group by its unit field, on the same ad-hoc exit.
      this.assertRecordUnitGrouped(query, cube);
      // [#5669] …and the `where`'s, third and last of the three request keys that
      // carry a field name. Its members are read from the filter TREE, not from
      // `cube.dimensions` — which on this path was minted from this very query,
      // bogus spelling included.
      this.assertWhereFields(query, cube, Object.keys(cube.dimensions));
      scope.register(cube);
      // A scalar query — only measures, no grouping (no `dimensions`/
      // `timeDimensions`) — is the first-class "metric over an object" path
      // (e.g. the `object-metric` KPI widget). Auto-inferring a count/sum cube
      // is the intended behaviour there, so log at debug. A query that groups
      // by an explicit dimension or time bucket almost certainly meant to hit a
      // registered cube; keep that at warn so a forgotten registration is loud.
      const isScalarMetric =
        (query.dimensions?.length ?? 0) === 0 && (query.timeDimensions?.length ?? 0) === 0;
      const message =
        `[Analytics] No cube registered for "${name}"; auto-inferred a minimal cube ` +
        `(sql="${name}", measures=${Object.keys(cube.measures).join(',') || '(none)'}, ` +
        `dimensions=${Object.keys(cube.dimensions).join(',') || '(none)'}). ` +
        `Define an explicit Cube in your stack for full control.`;
      if (isScalarMetric) this.logger.debug(message);
      else this.logger.warn(message);
      return;
    }

    // Cube exists — check for unknown measures referenced by the query and
    // augment the cube with suffix-inferred Metric definitions so callers
    // that pass `<field>_sum` / `<field>_avg` etc. get the right aggregation.
    //
    // [#5918] This is the SECOND measure mint, and it judges a dotted spelling
    // exactly as the ad-hoc one does — `mintableMeasureKey` owns the rule. It
    // has to: every cube that reaches this loop is one a caller did not mint in
    // this request — a configured cube, a registered or requested dataset's —
    // and the same spelling must get the same answer on it. When #5918 landed,
    // the ad-hoc path also REGISTERED what it inferred, so a cube minted by
    // `inferCubeFromQuery` arrived here from the second request onwards.
    // Measured on `origin/main` `01faeb13a`, one service, two queries:
    //
    //   ① measures: ['count']                        → SELECT COUNT(*) … (warms the registry)
    //   ② measures: ['owner.region_count_distinct']   → SELECT COUNT(DISTINCT region) AS "owner.region_count_distinct"
    //
    // i.e. the silent wrong column #5918 reports, reached through this loop
    // instead of that one. [#20381] That route is gone — an inferred cube now
    // lives only in its own request, so ② infers again — but the loop still
    // serves every configured cube, where the same refusal holds.
    //
    // A measure the cube DECLARES is never minted, so it never reaches the
    // rule — including a declared DOTTED key, which `lookupMember` resolves by
    // direct hit and which this loop must therefore check for verbatim FIRST or
    // it would refuse a cube's own authored vocabulary.
    //
    // [#25778] A dataset's duration measure is declared too, beside the cube
    // rather than in it (`DatasetScope.measureDurations`), so it is never
    // minted: the suffix rule would have read its name as a column to `sum`.
    //
    // [#28172] The loop is {@link mintCallerMeasures}, shared with the draft
    // preview, which mints the same spellings over the same compiled cube.
    const extraMeasures = mintCallerMeasures(query.measures, cube, name, scope.getCompiledDataset(name)?.durations);
    if (Object.keys(extraMeasures).length > 0) {
      const augmented: Cube = {
        ...cube,
        measures: { ...cube.measures, ...extraMeasures },
      };
      // [#4437] The cube's DECLARED measures are the ones a caller may name;
      // the suffix-inferred entries just added are a convenience, not a
      // vocabulary. Snapshot the declared list BEFORE registering the augmented
      // cube so the rejection can suggest what the caller could have meant —
      // and so a rejected query leaves the registry as it found it.
      this.assertMeasureFields(query, augmented, Object.keys(cube.measures), datasetDoor, scope.getCompiledDataset(name)?.durations);
      // [#5520] Dimensions are never augmented (nothing infers one), so the
      // authored/compiled list IS the vocabulary a caller may name — and the one
      // the rejection suggests.
      this.assertDimensionFields(query, augmented, Object.keys(cube.dimensions), datasetDoor);
      this.assertDimensionsGroupScalarColumns(query, augmented);
      // [#21044] Judged on the AUGMENTED cube: a suffix-inferred measure and an
      // authored one are one population for the aggregate × field-type table.
      this.assertMeasureFieldTypes(query, augmented);
      this.assertRecordCurrencyGrouped(query, augmented);
      this.assertRecordUnitGrouped(query, augmented);
      // [#5669] The `where` gate resolves a filter member through dimensions AND
      // measures (that is what the strategies do for a filter member), so it is
      // handed the AUGMENTED cube — a caller filtering on a suffix-inferred
      // measure must be judged against the same bag the strategy will read.
      this.assertWhereFields(query, augmented, Object.keys(cube.dimensions));
      scope.register(augmented);
      this.logger.debug(
        `[Analytics] Augmented cube "${name}" with inferred measures: ${Object.keys(extraMeasures).join(',')}`,
      );
    } else {
      // No inference happened — every measure is declared. Still validate: an
      // authored cube can declare a measure over a field the object dropped,
      // and a dataset a duration over a column it dropped.
      this.assertMeasureFields(query, cube, Object.keys(cube.measures), datasetDoor, scope.getCompiledDataset(name)?.durations);
      this.assertDimensionFields(query, cube, Object.keys(cube.dimensions), datasetDoor);
      this.assertDimensionsGroupScalarColumns(query, cube);
      this.assertMeasureFieldTypes(query, cube);
      this.assertRecordCurrencyGrouped(query, cube);
      this.assertRecordUnitGrouped(query, cube);
      this.assertWhereFields(query, cube, Object.keys(cube.dimensions));
    }
  }

  /**
   * [#21044] Refuse a `measures` entry whose aggregate the aggregate ×
   * field-type table (`AGGREGATE_FIELD_TYPE_COMPATIBILITY`) refuses for its
   * column's declared type — `INVALID_FIELD` / 400, naming the member the
   * caller wrote — before either strategy reads anything. The rule, the tiers,
   * the measurements and the envelope are
   * {@link assertCubeMeasureFieldTypesAccepted}'s
   * (`cube-measure-field-type-door.ts`); this method supplies the two answers
   * only the service has:
   *
   * - The measure and column a member resolves to are
   *   {@link declaredMeasureColumn}'s — {@link declaredMemberEntry}, the
   *   resolver {@link withDeclaredMeasureFormats} reads — and nothing else
   *   resolves a member to a field here. [#21129] A relationship-path column
   *   is located on the object its last hop reaches by the one hop resolver,
   *   with {@link hopReference}: the answer the field gate admitted the path
   *   with and the strategies join it by.
   * - The column's declared type is {@link AnalyticsServiceConfig.sourceFieldMeta}'s,
   *   the declaration the #20807 / #20912 door reads beside it.
   *
   * Runs after that door on every `ensureCube` path, so a `count_distinct`
   * measure keeps its own verdict and a member naming a column the object does
   * not have is answered as that first. Same stand-downs as that door: no
   * `sourceFieldMeta`, or a cube whose `sql` is not a bare object name.
   */
  private assertMeasureFieldTypes(query: AnalyticsQuery, cube: Cube): void {
    const fieldMeta = this.sourceFieldMeta;
    if (!fieldMeta) return;
    const object = typeof cube.sql === 'string' ? cube.sql.trim() : '';
    if (!object || !BARE_IDENTIFIER.test(object)) return;
    assertCubeMeasureFieldTypesAccepted(
      query,
      cube.name,
      (member) => declaredMeasureColumn(cube, member, object, this.hopReference),
      (o, field) => fieldMeta(o, field)?.type,
    );
  }

  /**
   * [ADR-0144 D6] Refuse a `sum` / `avg` / `min` / `max` measure over a
   * `record`-mode amount whose query does not group by the amount's code field
   * — `INVALID_FIELD` / 400, naming the member the caller wrote — before either
   * strategy reads anything. The rule and the envelope are
   * {@link assertRecordCurrencyAggregatesGrouped}'s
   * (`cube-record-currency-door.ts`); this method supplies the answers only the
   * service has: the measure column {@link declaredMeasureColumn} resolves
   * (the #21044 door's resolver), each dimension's column by the same
   * {@link declaredMemberEntry} lookup and hop resolver, and the code field off
   * {@link AnalyticsServiceConfig.sourceFieldMeta}.
   *
   * Runs after the #21044 door, so a pair the field-type table refuses is
   * answered as that first. Same stand-downs: no `sourceFieldMeta`, or a cube
   * whose `sql` is not a bare object name.
   */
  private assertRecordCurrencyGrouped(query: AnalyticsQuery, cube: Cube): void {
    const reads = this.recordModeReads(cube);
    if (reads) assertRecordCurrencyAggregatesGrouped(query, cube.name, reads.measureOf, reads.dimensionColumnOf, reads.currencyOf);
  }

  /**
   * What the record-currency and record-unit doors ask about `cube`, or
   * `undefined` where both stand down: no `sourceFieldMeta`, or a cube whose
   * `sql` is not a bare object name.
   */
  private recordModeReads(cube: Cube) {
    const fieldMeta = this.sourceFieldMeta;
    if (!fieldMeta) return undefined;
    const object = typeof cube.sql === 'string' ? cube.sql.trim() : '';
    if (!object || !BARE_IDENTIFIER.test(object)) return undefined;
    return {
      measureOf: (member: string) => declaredMeasureColumn(cube, member, object, this.hopReference),
      dimensionColumnOf: (member: string) => this.groupedColumnOf(cube, object, member),
      currencyOf: (o: string, field: string) => {
        const meta = fieldMeta(o, field);
        if (meta?.currencyField === undefined) return undefined;
        return { codeField: meta.currencyField, homeField: meta.homeAmountField };
      },
      unitFieldOf: (o: string, field: string) => fieldMeta(o, field)?.unitField,
    };
  }

  /**
   * [#46447] Why a total grouped by `dimensions` has no number for `measure`:
   * the judgment of the two doors, asked before the total's query is built.
   */
  private readonly notAddedReason: NotAddedReasonOf = (cube, measure, dimensions) => {
    const reads = this.recordModeReads(cube);
    if (!reads) return undefined;
    const query = { measures: [measure], dimensions };
    if (ungroupedRecordCurrency(query, reads.measureOf, reads.dimensionColumnOf, reads.currencyOf)) return 'currency';
    if (ungroupedRecordUnit(query, reads.measureOf, reads.dimensionColumnOf, reads.unitFieldOf)) return 'unit';
    return undefined;
  };

  /**
   * The column a `dimensions` entry groups by, for the record-currency and
   * record-unit doors: located by the same {@link declaredMemberEntry} lookup
   * and hop resolver {@link declaredMeasureColumn} reads, or `null` when no
   * column can be pinned.
   */
  private groupedColumnOf(cube: Cube, object: string, member: string): MeasureColumn | null {
    const entry = declaredMemberEntry(cube, member, 'dimension');
    const sql = (entry ? (typeof entry.sql === 'string' ? entry.sql : '') : member).trim();
    if (BARE_IDENTIFIER.test(sql)) return { object, column: sql, path: sql };
    if (!IDENTIFIER_PATH.test(sql)) return null;
    return {
      object: columnObjectOf(cube, object, sql, this.hopReference),
      column: sql.slice(sql.lastIndexOf('.') + 1),
      path: sql,
    };
  }

  /**
   * [ADR-0158 U7 R1] Refuse a `sum` / `avg` / `min` / `max` measure over a
   * `record`-mode quantity whose query does not group by the quantity's unit
   * field: `INVALID_FIELD` / 400, naming the member the caller wrote, before
   * either strategy reads anything. The rule and the envelope are
   * {@link assertRecordUnitAggregatesGrouped}'s (`cube-record-unit-door.ts`);
   * the resolvers and stand-downs are {@link assertRecordCurrencyGrouped}'s,
   * after which it runs, and the unit field is
   * {@link AnalyticsServiceConfig.sourceFieldMeta}'s `unitField`.
   */
  private assertRecordUnitGrouped(query: AnalyticsQuery, cube: Cube): void {
    const reads = this.recordModeReads(cube);
    if (reads) assertRecordUnitAggregatesGrouped(query, cube.name, reads.measureOf, reads.dimensionColumnOf, reads.unitFieldOf);
  }

  /**
   * [#20807] Refuse a GROUPED dimension whose column is a declared
   * structured-JSON field — `INVALID_FIELD` / 400, naming the member the caller
   * wrote — before either strategy builds anything. The rule, the
   * measurements and the envelope are {@link assertNoStructuredJsonDimension}'s
   * (`structured-json-dimension-door.ts`); this method supplies the three
   * answers only the service has.
   *
   * - The dimension `sql` a member resolves to is {@link declaredMemberEntry}'s
   *   (`cube.dimensions` only, the `'dimension'` kind the strategies'
   *   `resolveDimensionSql` / `resolveFieldName(…, 'dimension')` resolve by),
   *   and the member itself when the cube declares none — the column the
   *   strategies group by in that case.
   * - Its declared type is {@link AnalyticsServiceConfig.sourceFieldMeta}'s.
   * - [#21232] A relationship-path column is located on the object its last
   *   hop reaches by the one hop resolver, with {@link hopReference}: the
   *   answer the field gate admitted the path with and the strategies join it
   *   by.
   *
   * Runs after the dimension source-field gate on every `ensureCube` path, so a
   * member naming a column the object does not have is answered as that first.
   * Same stand-downs as that gate: no `sourceFieldMeta`, or a cube whose `sql`
   * is not a bare object name.
   */
  private assertDimensionsGroupScalarColumns(query: AnalyticsQuery, cube: Cube): void {
    const fieldMeta = this.sourceFieldMeta;
    if (!fieldMeta) return;
    const object = typeof cube.sql === 'string' ? cube.sql.trim() : '';
    if (!object || !BARE_IDENTIFIER.test(object)) return;
    assertNoStructuredJsonDimension(
      query,
      cube,
      object,
      (member) => {
        const entry = declaredMemberEntry(cube, member, 'dimension');
        if (!entry) return member;
        return typeof entry.sql === 'string' ? entry.sql : '';
      },
      (o, field) => {
        const meta = fieldMeta(o, field);
        if (typeof meta?.type !== 'string' || meta.type === '') return undefined;
        return { type: meta.type, multiple: meta.multiple === true };
      },
      this.hopReference,
    );
  }

  /**
   * [#4437] Reject a measure whose SOURCE FIELD the backing object does not
   * have, BEFORE the strategy compiles it into SQL.
   *
   * `inferMeasure` maps a suffix convention onto a field name and has no way to
   * know whether that field exists: `ghost_sum` happily became `SUM(ghost)`, the
   * driver threw `no such column`, and the caller got
   * `500 {"code":"SQLITE_ERROR","message":"Internal server error"}` — a driver
   * error class on the wire, and nothing actionable, for what is a plain typo.
   * The DATA route has refused the same mistake with a `400 INVALID_FIELD`
   * naming the field since #4315/#4254; this is the analytics half of that
   * answer, and it is deliberately the SAME envelope (`code`/`field`/`object`/
   * `param`) so one mistake has one shape across both routes.
   *
   * What it checks, and what it deliberately does not:
   *
   * - Only when the cube's `sql` is a bare OBJECT NAME. An authored cube whose
   *   `sql` is a real SQL expression has no field list to check against.
   * - Only when {@link AnalyticsServiceConfig.getObjectFieldNames} answers.
   *   Absent hook / unknown object → stand down (see the config field's doc).
   * - Only measures whose source is a BARE COLUMN. `count(*)` has no source
   *   field, and a dotted reference (`account.industry`) resolves through a
   *   join whose target this check cannot see — both pass through untouched.
   * - `id` / `created_at` / `updated_at` are admitted unconditionally, matching
   *   the data path's `resolveQueryFields`: they are engine-assigned rather than
   *   declared, and a gate stricter than the engine it guards would reject
   *   queries that used to work.
   *
   * [#5918] Its `stripPrefix` below is deliberately NOT narrowed the way the two
   * MINTS were. This is a RESOLVER — it mirrors `lookupMember`'s tiers to answer
   * "which Metric will the strategy read", and that tier order did not change.
   * What changed is what can reach it: a dotted measure is now either a
   * `<cube>.` qualifier or a key the cube itself declares, because every other
   * dotted spelling is refused at the mint before this gate runs.
   *
   * [ADR-0021, ADR-0149 D1] `datasetDoor` words the remedy for a dataset
   * query, which reaches this gate only through a DECLARED measure (an
   * undeclared one is refused first, as undeclared): the hint about
   * suffix-inferred measures is true of the cube door alone, so on the dataset
   * door the refusal points at the measure's declared field instead.
   *
   * A dataset duration measure (`duration: { from, to }`, #25778) is judged
   * the same way, on each of its two columns: it is declared beside the cube
   * (`durations`, the compiled dataset's), not in it, so it is resolved
   * through {@link durationMeasureIn} FIRST, as every other reader of it
   * resolves it. A column the object does not have is refused with the same
   * envelope as a measure's `field`, naming the column and the slot.
   */
  private assertMeasureFields(
    query: AnalyticsQuery,
    cube: Cube,
    declaredMeasures: string[],
    datasetDoor = false,
    durations?: Readonly<Record<string, DurationMeasureSpec>>,
  ): void {
    const probe = this.getObjectFieldNames;
    if (!probe) return;
    const measures = query.measures ?? [];
    if (measures.length === 0) return;

    const object = typeof cube.sql === 'string' ? cube.sql.trim() : '';
    if (!object || !BARE_IDENTIFIER.test(object)) return;
    const fieldNames = probe(object);
    if (!fieldNames || fieldNames.length === 0) return;
    const known = new Set<string>([...fieldNames, 'id', 'created_at', 'updated_at']);

    const stripPrefix = (m: string) => (m.includes('.') ? m.split('.').slice(1).join('.') : m);
    /** The source field a measure aggregates, or null when there is nothing to check. */
    const sourceFieldOf = (measure: string): string | null => {
      const metric = cube.measures[stripPrefix(measure)] as { type?: string; sql?: unknown } | undefined;
      if (!metric) return null;
      // `count(*)` is the one legitimately field-less aggregate.
      if (metric.type === 'count' && (metric.sql === '*' || metric.sql == null)) return null;
      const source = typeof metric.sql === 'string' ? metric.sql.trim() : '';
      if (!source || source === '*' || !BARE_IDENTIFIER.test(source)) return null;
      return source;
    };

    /**
     * Every source field a measure reads, each with the duration slot that
     * names it (none for a cube metric's one column). A duration measure is
     * resolved first and reads its two columns.
     */
    const sourcesOf = (measure: string): Array<{ source: string; slot?: 'from' | 'to' }> => {
      const duration = durationMeasureIn(durations, measure, cube.name);
      if (duration) {
        return (['from', 'to'] as const)
          .filter((slot) => typeof duration[slot] === 'string' && BARE_IDENTIFIER.test(duration[slot]))
          .map((slot) => ({ source: duration[slot], slot }));
      }
      const source = sourceFieldOf(measure);
      return source ? [{ source }] : [];
    };

    // Two passes so the rejection can suggest the measures that WOULD have
    // worked. On the auto-inference path `cube.measures` already carries the
    // caller's own bogus spelling (it was inferred from the query moments ago),
    // so echoing the cube's measure list verbatim would offer the typo back as
    // a valid alternative — the one suggestion guaranteed to be wrong.
    // [#39769] A dataset's duration measures are declared beside the cube, so
    // they are offered too, and every offered name is judged as the caller's
    // is: one whose column the object does not have (a disabled package's
    // withheld field included) would be refused next, so it is not offered.
    const readsKnownFields = (m: string) => sourcesOf(m).every(({ source }) => known.has(source));
    if (measures.every(readsKnownFields)) return;
    const usable = [...declaredMeasures, ...Object.keys(durations ?? {})].filter(readsKnownFields);

    for (const measure of measures) {
      const unknown = sourcesOf(measure).find(({ source }) => !known.has(source));
      if (!unknown) continue;
      const { source, slot } = unknown;

      const reads = slot ? `reads \`duration.${slot}\` field '${source}'` : `aggregates field '${source}'`;
      const err = new Error(
        `Measure '${measure}' on cube '${cube.name}' ${reads}, which object ` +
          `'${object}' does not have. ` +
          `Valid measures: ${usable.join(', ') || '(none)'}. ` +
          (slot
            ? `The dataset declares this duration over '${source}': point its \`duration.${slot}\` at one of the ` +
              `object's datetime fields, or remove the measure`
            : datasetDoor
            ? `The dataset declares this measure over '${source}': point its \`field\` at one of the ` +
              `object's fields, or remove the measure`
            : `Other measures are inferred from the object's OWN fields as ` +
              `'<field>_sum' / '_avg' / '_min' / '_max' / '_count_distinct', so check the spelling of ` +
              `'${source}'`) +
          ` — known fields: ${[...fieldNames].sort().join(', ')}.`,
      ) as Error & { code?: string; status?: number; field?: string; object?: string; param?: string; measure?: string };
      err.code = 'INVALID_FIELD';
      err.status = 400;
      err.field = source;
      err.object = object;
      err.param = 'measures';
      err.measure = measure;
      // A real field a disabled package withholds is no typo: the door may say which package.
      const subject = slot
        ? `Measure '${measure}' on cube '${cube.name}' reads, as its \`duration.${slot}\`,`
        : `Measure '${measure}' on cube '${cube.name}' aggregates`;
      throw carryWithheldDisclosure(err, withheldFieldDisclosure(this.getWithheldExtensionFields, subject, source, object));
    }
  }

  /**
   * [#5520] Reject a DIMENSION whose source field the backing object does not
   * have, BEFORE the strategy compiles it into `GROUP BY`.
   *
   * The symmetric half of {@link assertMeasureFields}. #4437 closed the measure
   * side and stopped there, so the identical mistake one request key over still
   * reached the driver:
   *
   * ```
   * POST /analytics/query {"cube":"crm_account","measures":["account_count"],"dimensions":["bogus_dim"]}
   * → 500 {"code":"SQLITE_ERROR","message":"Internal server error"}
   *
   * POST /analytics/dataset/query {"selection":{"dimensions":["bogus_dim"],…}}
   * → 500 {"code":"ANALYTICS_QUERY_FAILED",
   *        "error":"SELECT bogus_dim AS \"bogus_dim\", … GROUP BY bogus_dim - no such column: bogus_dim"}
   * ```
   *
   * A driver error class as the caller's `error.code` is the ADR-0112 violation
   * #4437 named, and the dataset face additionally echoed the generated
   * statement — physical table and column names — back to the caller. The
   * envelope here is deliberately the SAME as the measure gate's
   * (`INVALID_FIELD`/400 + `field`/`object`/`param`), because "the query names a
   * field the object does not have" is ONE mistake and must have one wire shape
   * whichever member kind carried it.
   *
   * What it checks, and what it deliberately does not:
   *
   * - **Both dimension keys.** `query.dimensions` and `query.timeDimensions`
   *   land in the same `cube.dimensions` bag, are resolved by the same
   *   `lookupMember`, and produced the same 500 (a bogus time dimension became
   *   `date_trunc('month', bogus_at)`); `param` reports which key carried it.
   * - **An UNDECLARED but real field stays legal.** `dimensions: ['phone']` on a
   *   cube that never declared `phone` groups by `phone` today — the dimension
   *   twin of measure auto-inference, and an established contract. So the
   *   question asked is "does the OBJECT have this field", never "did the cube
   *   declare this dimension". An undeclared member is checked against the
   *   object under the name the strategies would use as the column (their own
   *   `resolveDimensionSql`/`resolveFieldName` fallback: the member itself).
   * - Only when the cube's `sql` is a bare OBJECT NAME, only when
   *   {@link AnalyticsServiceConfig.getObjectFieldNames} answers, and only for
   *   sources that are BARE COLUMNS — same three stand-downs as the measure
   *   gate, for the same reasons (no field list to check against; nothing
   *   authoritative to consult; a dotted reference resolves through a join whose
   *   target this gate cannot see, so it belongs to the join allowlist).
   * - `id` / `created_at` / `updated_at` are admitted unconditionally, matching
   *   the data path's `resolveQueryFields`.
   *
   * Runs after the measure gate and before the `where` gate on each `ensureCube`
   * path, so a query that gets several wrong is answered about its measure
   * first — one rejection at a time, naming a real mistake either way.
   *
   * [ADR-0021, ADR-0149 D1] On the dataset door (`datasetDoor`) an undeclared
   * dimension is refused first, as undeclared, so this gate meets only a
   * DECLARED one, and "the object's own fields may be used without declaring
   * them" is false there: the refusal points at the dimension's declared
   * field instead. The cube door keeps the hint.
   */
  private assertDimensionFields(query: AnalyticsQuery, cube: Cube, declaredDimensions: string[], datasetDoor = false): void {
    const probe = this.getObjectFieldNames;
    if (!probe) return;
    /** Every dimension this query names, tagged with the request key it came from. */
    const members: Array<{ member: string; param: 'dimensions' | 'timeDimensions' }> = [
      ...(query.dimensions ?? []).map((member) => ({ member, param: 'dimensions' as const })),
      ...(query.timeDimensions ?? []).map((td) => ({ member: td.dimension, param: 'timeDimensions' as const })),
    ];
    if (members.length === 0) return;

    const object = typeof cube.sql === 'string' ? cube.sql.trim() : '';
    if (!object || !BARE_IDENTIFIER.test(object)) return;
    const fieldNames = probe(object);
    if (!fieldNames || fieldNames.length === 0) return;
    const known = new Set<string>([...fieldNames, 'id', 'created_at', 'updated_at']);

    /**
     * The `cube.dimensions` key a member resolves to (for the suggestion list)
     * and the column it groups by — `source: null` meaning "nothing to check".
     *
     * [#5669] The body moved to the module-level {@link resolveMemberSource},
     * shared with the `where` gate. `'dimension'` keeps this call site's
     * resolution exactly as #5520 wrote it: `cube.dimensions` only, matching
     * `resolveDimensionSql` / `resolveFieldName(…, 'dimension')`.
     */
    const resolve = (member: string): { key: string; source: string | null } =>
      resolveMemberSource(cube, member, 'dimension');

    // Two passes, for the reason the measure gate has two: on the auto-inference
    // path `cube.dimensions` was minted from this very query, so echoing its keys
    // verbatim would offer the caller their own typo back as a valid alternative.
    const invalid = new Set<string>();
    for (const { member } of members) {
      const { key, source } = resolve(member);
      if (source && !known.has(source)) invalid.add(key);
    }
    if (invalid.size === 0) return;
    const usable = declaredDimensions.filter((d) => !invalid.has(d));

    for (const { member, param } of members) {
      const { source } = resolve(member);
      if (!source || known.has(source)) continue;

      const kind = param === 'timeDimensions' ? 'Time dimension' : 'Dimension';
      const verb = param === 'timeDimensions' ? 'buckets' : 'groups by';
      const err = new Error(
        `${kind} '${member}' on cube '${cube.name}' ${verb} field '${source}', which object ` +
          `'${object}' does not have. ` +
          `Valid dimensions: ${usable.join(', ') || '(none)'}. ` +
          (datasetDoor
            ? `The dataset declares this dimension over '${source}': point its \`field\` at one of the ` +
              `object's fields, or remove the dimension`
            : `Any of the object's OWN fields may also be used as a dimension without the cube ` +
              `declaring it, so check the spelling of '${source}'`) +
          ` — known fields: ${[...fieldNames].sort().join(', ')}.`,
      ) as Error & { code?: string; status?: number; field?: string; object?: string; param?: string; dimension?: string };
      err.code = 'INVALID_FIELD';
      err.status = 400;
      err.field = source;
      err.object = object;
      err.param = param;
      err.dimension = member;
      throw carryWithheldDisclosure(err, withheldFieldDisclosure(this.getWithheldExtensionFields, `${kind} '${member}' on cube '${cube.name}' ${verb}`, source, object));
    }
  }

  /**
   * [#28258] Refuse a selected member spelled through a relationship path the
   * compiled dataset does not declare in its `include` — `INVALID_FIELD` / 400,
   * naming the member as the request spelled it and the first unbacked path —
   * before either strategy compiles it, and on the draft preview.
   *
   * A dotted member no dimension declares is the strategies' synthetic relation
   * traversal ({@link declaredMemberEntry}'s last case), which
   * {@link assertDimensionFields} deliberately leaves alone. Measured on
   * `origin/main` `eeec88d14` (real SQLite), `os28258_deal.bogus` and
   * `account.name` over a dataset with no `include` got three answers: the
   * native strategy's join allowlist refused `DATASET_INVALID`, the ObjectQL
   * strategy refused the first from the driver and SERVED the second by joining
   * a relationship the dataset never declared, and the draft preview grouped
   * every row under one `null` key. The verdict is about one request entry,
   * so it is the member-level envelope ({@link invalidMemberError}), the shape
   * the other dimension and measure gates answer.
   *
   * - [#28556, #28557] Every position a request member reaches a join from
   *   ({@link relationshipMembers}): `dimensions`, then `timeDimensions`, then
   *   the `where` leaves. Measured on `0b6a52e8`, an unbacked dotted
   *   `timeDimensions` entry answered the ObjectQL strategy's cross-object
   *   bucket refusal when bucketed and the native allowlist's
   *   `DATASET_INVALID` when only windowed, and the preview dropped the axis;
   *   an unbacked dotted `runtimeFilter` member answered `DATASET_INVALID`
   *   (native), the cross-object filter refusal (ObjectQL) and `[]` or, under
   *   an `$or`, the other arm's rows (preview).
   * - Only on a compiled dataset (`allowed` defined): a hand-authored cube's
   *   configured hook stays the strategy's to enforce, as it was.
   * - Only a member that resolves to no declared member: `<cube>.region` and
   *   `<object>.region` resolve to the declared `region`, a declared member's
   *   own path was judged when the dataset compiled, and an expression
   *   registers no join.
   * - The native strategy's own allowlist stays, unchanged, behind this gate
   *   (a hand-authored cube still reaches it).
   *
   * Asked in {@link callCtx} after the object, body, internal-field and
   * field-level verdicts, and at the same point on the draft preview: a path
   * through an object the caller may not read keeps that object's 403
   * (#20933, which a gate in `ensureCube` would have pre-empted).
   */
  private assertDimensionJoinsBacked(
    query: AnalyticsQuery,
    cube: Cube | undefined,
    allowed: ReadonlySet<string> | undefined,
  ): void {
    if (!cube || !allowed) return;
    for (const { member, param, declared, column } of relationshipMembers(query, cube, false)) {
      if (declared) continue;
      const path = unbackedRelationshipPath(column, allowed);
      if (path === null) continue;
      const declaredPaths = [...allowed].map((alias) => alias.replace(/__/g, '.')).sort();
      throw invalidMemberError(
        `${RELATIONSHIP_MEMBER_NOUN[param]} '${member}' on cube '${cube.name}' traverses relationship path '${path}', which the ` +
          `dataset does not declare in its \`include\`. Only fields along a declared relationship path are ` +
          `joinable — declared paths: ${declaredPaths.join(', ') || '(none)'}. ` +
          `Valid dimensions: ${Object.keys(cube.dimensions).join(', ') || '(none)'}.`,
        { member, param, cube: cube.name },
      );
    }
  }

  /**
   * [#31944] Refuse a member spelled through a relationship hop that names no
   * field of the object it leaves — `INVALID_FIELD` / 400, naming the member
   * and the hop — before either strategy compiles it.
   *
   * Measured on `c9246279` (real SQLite), a hand-authored cube over a deal with
   * no field `nope`: `nope.region` answered `DATABASE_ERROR` / 500 on the
   * native strategy as a `where` leaf, a dimension and a windowed time
   * dimension, and three different 400 sentences on the engine-aggregate
   * strategy (its cross-object filter refusal, the engine's groupBy guard, its
   * cross-object bucket refusal). The hop resolver's alias tier names an object
   * `nope` for it, which the field probe cannot answer for, so
   * {@link assertRelationshipColumnsExist} stands down. A compiled dataset
   * refuses the same input through {@link assertDimensionJoinsBacked} (its
   * `include`), which a hand-authored cube does not have.
   *
   * Each hop is read through the one hop resolver ({@link resolvePathHops},
   * with {@link hopReference}), and only a hop the cube does not declare as a
   * join is judged: its field must be among
   * {@link AnalyticsServiceConfig.getObjectFieldNames}' answer for the object
   * it leaves. Stands down as the other source-field gates do: no probe, no
   * answer for that object (an unknown hop past the first leaves an object
   * nobody can probe), or a cube whose `sql` is a statement rather than an
   * object name. A path the cube's allowlist does not back
   * (`getAllowedRelationships`) is left to its owner's refusal, as in
   * {@link assertRelationshipColumnsExist}. A field that exists but is not a
   * relationship is not judged here.
   */
  private assertRelationshipHopsDeclared(
    query: AnalyticsQuery,
    cube: Cube | undefined,
    allowed: ReadonlySet<string> | undefined,
  ): void {
    if (!cube) return;
    for (const found of this.undeclaredRelationshipHops(query, cube)) {
      if (allowed && unbackedRelationshipPath(found.column, allowed) !== null) continue;
      const hop = found.hops[found.index];
      const path = hop.alias.replace(/__/g, '.');
      const err = invalidMemberError(
        `${RELATIONSHIP_MEMBER_NOUN[found.param]} '${found.member}' on cube '${cube.name}' walks relationship '${hop.field}' ` +
          `(path '${path}'), which object '${hop.from}' does not have as a field. Each segment before the column ` +
          `must name a relationship field of the object before it — known fields of '${hop.from}': ` +
          `${[...found.fieldNames].sort().join(', ')}.`,
        { member: found.member, param: found.param, cube: cube.name },
      ) as Error & { field?: string; object?: string };
      err.field = hop.field;
      err.object = hop.from;
      // A relationship field a disabled package withholds is no stale path: the door may say which package.
      throw carryWithheldDisclosure(err, withheldFieldDisclosure(
        this.getWithheldExtensionFields,
        `${RELATIONSHIP_MEMBER_NOUN[found.param]} '${found.member}' on cube '${cube.name}' walks relationship`,
        hop.field, hop.from,
      ));
    }
  }

  /**
   * [#38253] Each relationship member's first hop that names no field of the
   * object it leaves, in request order — what
   * {@link assertRelationshipHopsDeclared} refuses, with the same stand-downs
   * (no probe, no answer for the object a hop leaves, a cube whose `sql` is a
   * statement rather than an object name, a hop the cube declares as a join)
   * and without the allowlist question, which the gate asks.
   *
   * Read on its own by {@link callCtx}: the hop resolver names the object past
   * such a hop after its alias (`account__a`), which is no object, so the read
   * admission must not judge it ahead of the refusal (see
   * {@link objectsBeforeUndeclaredHops}).
   */
  private undeclaredRelationshipHops(query: AnalyticsQuery, cube: Cube): UndeclaredRelationshipHop[] {
    const probe = this.getObjectFieldNames;
    if (!probe) return [];
    const baseObject = typeof cube.sql === 'string' ? cube.sql.trim() : '';
    if (!baseObject || !BARE_IDENTIFIER.test(baseObject)) return [];
    const out: UndeclaredRelationshipHop[] = [];
    for (const { member, param, column } of relationshipMembers(query, cube, true)) {
      const hops = resolvePathHops(cube, baseObject, column.split('.').slice(0, -1), this.hopReference);
      for (let index = 0; index < hops.length; index++) {
        const hop = hops[index];
        if (hop.via === 'join') continue;
        const fieldNames = probe(hop.from);
        if (!fieldNames || fieldNames.length === 0) break;
        if (fieldNames.includes(hop.field)) continue;
        out.push({ member, param, column, hops, index, fieldNames });
        break;
      }
    }
    return out;
  }

  /**
   * [#28558] Refuse a member spelled through a DECLARED relationship path to a
   * column the related object does not have — `INVALID_FIELD` / 400, naming the
   * member, the column and the object — before either strategy compiles it,
   * and on the draft preview.
   *
   * {@link assertDimensionFields} and {@link assertWhereFields} judge the base
   * object's columns and stand down on a dotted path ("it belongs to the join
   * allowlist"), and the allowlist judges only the path. So, measured on
   * `0b6a52e8` (real SQLite), `account.bogus` over a dataset that includes
   * `account` reached SQL on the native strategy and answered
   * `DATABASE_ERROR` / 500, as a dimension, as a `runtimeFilter` member and
   * as a dataset measure's `field` (`max` of `account.bogus`: the measure
   * gate and the dataset compile both stand down on a dotted source),
   * while the ObjectQL strategy refused it 400 (the engine's groupBy guard, or
   * its cross-object filter refusal) and the preview served one `null` group.
   *
   * The object is the one the hop resolver names for the path's last hop
   * ({@link resolvePathHops}, the resolver the admission and the strategies
   * read), and its columns are {@link AnalyticsServiceConfig.getObjectFieldNames}'
   * answer, with the same three stand-downs as the base-object gates: no probe,
   * no answer for that object, or a path this gate does not resolve. `id`,
   * `created_at` and `updated_at` are admitted as they are there. Asked right
   * after {@link assertDimensionJoinsBacked}, so an unbacked path keeps that
   * refusal.
   *
   * [#31881] Asked on a hand-authored cube too. Measured on `80c4c9a2` (real
   * SQLite), `vendor.nope` and `vendor.region` (a lookup to an object with no
   * `region`) reached SQL on the native strategy through `query()` and
   * answered `DATABASE_ERROR` / 500 as a `where` leaf, a dimension and a
   * windowed time dimension, where a compiled dataset refused the same input
   * here. `allowed` is the allowlist the native strategy enforces for the cube
   * (`getAllowedRelationships`): a compiled dataset's `include`, else the
   * configured hook, else none. A path that list does not back is left to its
   * owner's refusal; with no list, every path is judged. An unknown hop (no
   * relationship field of that name) resolves to an object the probe cannot
   * answer for, and stands down as before; so does a cube whose `sql` is a
   * statement rather than an object name.
   */
  private assertRelationshipColumnsExist(
    query: AnalyticsQuery,
    cube: Cube | undefined,
    allowed: ReadonlySet<string> | undefined,
  ): void {
    const probe = this.getObjectFieldNames;
    if (!probe || !cube) return;
    const baseObject = typeof cube.sql === 'string' ? cube.sql.trim() : '';
    if (!baseObject || !BARE_IDENTIFIER.test(baseObject)) return;
    for (const { member, param, column } of relationshipMembers(query, cube, true)) {
      if (allowed && unbackedRelationshipPath(column, allowed) !== null) continue;
      const segments = column.split('.');
      const field = segments[segments.length - 1];
      const hops = resolvePathHops(cube, baseObject, segments.slice(0, -1), this.hopReference);
      const object = hops[hops.length - 1].object;
      const fieldNames = probe(object);
      if (!fieldNames || fieldNames.length === 0) continue;
      if (new Set<string>([...fieldNames, 'id', 'created_at', 'updated_at']).has(field)) {
        if (param === 'where') this.assertFilterFieldStored(cube, member, object, field);
        continue;
      }
      const err = invalidMemberError(
        `${RELATIONSHIP_MEMBER_NOUN[param]} '${member}' on cube '${cube.name}' reads field '${field}' through ` +
          `relationship path '${segments.slice(0, -1).join('.')}', which object '${object}' does not have. ` +
          `Check the spelling of '${field}' — known fields of '${object}': ${[...fieldNames].sort().join(', ')}.`,
        { member, param, cube: cube.name },
      ) as Error & { field?: string; object?: string };
      err.field = field;
      err.object = object;
      throw carryWithheldDisclosure(err, withheldFieldDisclosure(
        this.getWithheldExtensionFields,
        `${RELATIONSHIP_MEMBER_NOUN[param]} '${member}' on cube '${cube.name}' reads, through relationship path '${segments.slice(0, -1).join('.')}',`,
        field, object,
      ));
    }
  }

  /**
   * [#28555] The draft preview's refusal of any member it would read through a
   * relationship path — `INVALID_FIELD` / 400, naming the member — asked after
   * {@link assertDimensionJoinsBacked} and {@link assertRelationshipColumnsExist},
   * so an unbacked path and a missing related column keep the live faces' one
   * answer and only a path the live strategies serve reaches it.
   *
   * The preview evaluates the base object's PENDING seed rows in memory
   * (`evaluateAnalyticsQueryOverRows`) and has no join. Measured on `0b6a52e8`
   * (real SQLite): a backed `account.name` (dataset `include: ['account']`),
   * a declared `account_name` over `account.name`, and a backed `account.id`
   * each served one `null` group holding the whole total, where both live
   * strategies served the real groups; a backed `runtimeFilter` member served
   * `[]`; a windowed backed time dimension served a total of `0`. A
   * dataset measure, dataset `filter` or measure `filter` over a related
   * field is read the same way, so each is refused here too.
   *
   * Refused rather than joined: a join here would read the RELATED object's
   * rows, which may live in its own pending seed, in the published table, or
   * both, and are keyed differently in each (a seed row references a lookup by
   * its external id, a stored row by `id`); and it would read an object this
   * branch neither admits nor scopes today ({@link cubeObjects}). That is a
   * second query engine with its own admission, not a gate. A refusal names
   * the member and says what to do, where the `null` group looked like an
   * answer.
   */
  private assertPreviewJoinsNothing(query: AnalyticsQuery, cube: Cube): void {
    const baseObject = typeof cube.sql === 'string' ? cube.sql.trim() : cube.name;
    for (const { member, param, column } of relationshipMembers(query, cube, true)) {
      throw invalidMemberError(
        `${RELATIONSHIP_MEMBER_NOUN[param]} '${member}' on cube '${cube.name}' reads '${column}' through relationship ` +
          `path '${column.split('.').slice(0, -1).join('.')}'. The draft preview evaluates the drafted seed rows of ` +
          `'${baseObject}' alone and joins no related object, so it cannot answer this member: publish the draft to ` +
          `query it through the live strategies, or preview without it.`,
        { member, param, cube: cube.name },
      );
    }
  }

  /**
   * [#5669] Reject a `where` member whose source field the backing object does
   * not have, BEFORE the strategy compiles it into `WHERE`.
   *
   * The third and last param of one defect. #4437 gated `measures`, #5520 gated
   * `dimensions`/`timeDimensions`, and the filter face — the request key that
   * most often carries a hand-typed field name — had no gate at all:
   *
   * ```
   * POST /analytics/query {"cube":"crm_account","measures":["count"],"where":{"bogus_col":"x"}}
   * → SELECT COUNT(*) AS "count" FROM "crm_account" WHERE bogus_col = $1
   * → 500 {"code":"SQLITE_ERROR","message":"Internal server error"}
   * ```
   *
   * Same envelope as its two siblings (`INVALID_FIELD`/400 + `field`/`object`/
   * `param`), because "the query names a field the object does not have" is ONE
   * mistake whichever request key carried it, and the DATA route has answered it
   * that way since #4315/#4254 (`resolveQueryFields`).
   *
   * # Where the field names come from: the SQL producer's own reader
   *
   * The members are collected through `normalizeAnalyticsFilterTree` +
   * `collectFilterLeaves` — the SAME pair both strategies call to build the
   * predicate. This is deliberate and is the whole reason this gate is not a
   * second filter-tree walker: a hand-rolled walk would have to re-derive
   * `$and`/`$or`/`$not` recursion, `$`-prefixed operator keys, `$between`
   * lowering, the nested-relation condition (`{owner: {region: 'NA'}}` names
   * the member `owner`, since #20887 carried as written for the engine) and the
   * #5334 array lowering, and every divergence
   * would show up as "the field the gate saw" not being "the column that reached
   * SQL" — in either direction (a phantom rejection, or a hole).
   * `collectFilterLeaves` discards structure, which is exactly right here:
   * whether a predicate sits under an `$or` changes nothing about whether its
   * column exists. (Its doc's warning — never rebuild a predicate from this list
   * — does not apply; this gate builds nothing.)
   *
   * # Three stand-downs at query level, plus the per-member ones
   *
   * - No {@link AnalyticsServiceConfig.getObjectFieldNames}, cube `sql` that is
   *   not a bare object name, or a probe that cannot answer for the object — the
   *   same three tiers as the measure and dimension gates, for the same reasons.
   * - A `where` the normalizer REFUSES (an unknown operator, a non-array
   *   `$and`, an unlowerable filter array) is not judged here: this gate stands
   *   down and lets the refusal happen where it already does. Those inputs
   *   already answer `INVALID_FILTER`/400 from the strategy (#5352/#5367's
   *   geography, not this gate's), and pulling them forward into `ensureCube`
   *   would newly refuse them on the draft-preview path too, whose
   *   `matchesWhere` never consults the normalizer at all. A field gate that
   *   cannot read the tree has nothing to say about it.
   * - Per member, {@link resolveMemberSource} stands down on an expression `sql`
   *   and on a dotted relation traversal — for the dimension gate's reasons.
   *
   * # Array `where` IS gated, and #5353's fix did not change that
   *
   * Since #5334 an array `where` is lowered by `normalizeAnalyticsFilterTree`
   * and compiles to the identical predicate — a measured fact,
   * `where: [['bogus_col','=','x']]` and `where: {bogus_col: 'x'}` both produce
   * `WHERE bogus_col = $1` and hand `executeAggregate` the same
   * `{bogus_col: 'x'}`. Gating one spelling and not the other would answer one
   * mistake two ways, which is the split this whole gate family exists to close.
   *
   * `inferCubeFromQuery` used to skip an array `where` when minting the ad-hoc
   * cube's `dimensions` — a separate question (the cube's dimension VOCABULARY,
   * not which columns reach the driver), fixed by #5353 by lowering before
   * reading keys. Because this gate reads filter LEAVES rather than
   * `cube.dimensions`, that fix could not change its verdicts, and measurement
   * confirms it did not: the array where's keys now reach `cube.dimensions`, so
   * {@link resolveMemberSource} takes the DECLARED-dimension branch for those
   * members instead of the undeclared-bare-column one — and both branches yield
   * the same `source` for the same member, since the minted dimension's `sql` IS
   * the member name. What did change is the rejection's suggestion list, in the
   * direction that closes the split: `Valid filter members:` now reads the same
   * for both spellings of one filter.
   */
  private assertWhereFields(query: AnalyticsQuery, cube: Cube, declaredDimensions: string[]): void {
    const where = (query as { where?: unknown }).where;
    if (!where || typeof where !== 'object') return;

    /** Every member the compiled predicate will bind against, structure discarded. */
    let members: string[];
    try {
      // [ADR-0053 D-D1, amended — #5930 step 3] The tree the strategies compile
      // is LOWERED; this gate reads the same lowering, so a member the
      // lowering's NULL guard names is a member it judges. The column-type
      // reader is immaterial here: the whole-day rule and the `$between` split
      // never change which member a leaf names.
      members = collectFilterLeaves(normalizeAnalyticsFilterTree(query, NO_DATETIME_COLUMNS)).map((leaf) => leaf.member);
    } catch {
      // A `where` this layer refuses outright — see the stand-down note above.
      return;
    }
    if (members.length === 0) return;

    // [#35543] An empty or blank filter key is refused first. It needs no
    // field probe: no object has such a field. Before, the empty key compiled
    // `WHERE  = $1` (500 DATABASE_ERROR) and the blank one reached the
    // field-read gate (403 PERMISSION_DENIED), where `/data` answers both
    // `400 INVALID_FIELD`.
    for (const member of members) assertWhereMemberIsFieldName(cube, member);

    const probe = this.getObjectFieldNames;
    if (!probe) return;
    const object = typeof cube.sql === 'string' ? cube.sql.trim() : '';
    if (!object || !BARE_IDENTIFIER.test(object)) return;
    const fieldNames = probe(object);
    if (!fieldNames || fieldNames.length === 0) return;
    const known = new Set<string>([...fieldNames, 'id', 'created_at', 'updated_at']);

    // Two passes, for the reason the measure and dimension gates have two: on the
    // auto-inference path `inferCubeFromQuery` mints the `where`'s own field keys
    // into `cube.dimensions` — since #5353 for the array spelling too — so
    // echoing that bag verbatim would offer the caller their own typo back as a
    // valid filter member.
    const invalid = new Set<string>();
    for (const member of members) {
      const { key, source } = resolveMemberSource(cube, member, 'any');
      if (source && !known.has(source)) invalid.add(key);
    }
    if (invalid.size === 0) {
      // [#44367] Every field exists; a formula field still has no column.
      for (const member of members) {
        const { source } = resolveMemberSource(cube, member, 'any');
        if (source) this.assertFilterFieldStored(cube, member, object, source);
      }
      return;
    }
    const usable = declaredDimensions.filter((d) => !invalid.has(d));

    for (const member of members) {
      const { source } = resolveMemberSource(cube, member, 'any');
      if (!source || known.has(source)) continue;

      const err = new Error(
        `Filter member '${member}' in 'where' on cube '${cube.name}' constrains field ` +
          `'${source}', which object '${object}' does not have. ` +
          `Valid filter members: ${usable.join(', ') || '(none)'}. ` +
          `Any of the object's OWN fields may also be filtered on without the cube ` +
          `declaring it, so check the spelling of ` +
          `'${source}' — known fields: ${[...fieldNames].sort().join(', ')}.`,
      ) as Error & { code?: string; status?: number; field?: string; object?: string; param?: string; member?: string };
      err.code = 'INVALID_FIELD';
      err.status = 400;
      err.field = source;
      err.object = object;
      err.param = 'where';
      err.member = member;
      throw carryWithheldDisclosure(err, withheldFieldDisclosure(this.getWithheldExtensionFields, `Filter member '${member}' in 'where' on cube '${cube.name}' constrains`, source, object));
    }
  }

  /**
   * [#44367] Refuse a filter member whose `field` the `object` declares VIRTUAL
   * (the spec's `isVirtualSearchField`, today `formula`) — `INVALID_FIELD` /
   * 400, in the words of the engine's own refusal (`filter-comparand-shape.ts`,
   * #8296), so that the native strategy and the draft preview answer as the
   * ObjectQL strategy does. Before, the native strategy compiled the field as a
   * column (`DATABASE_ERROR` / 500, or no rows on a SQLite that reads an
   * unknown quoted name as text), and the preview served no rows or a total of
   * `0`.
   *
   * The sentence names the key the author wrote, never the member the dataset
   * door minted for it ({@link authoredFilterKey}). A declared dimension of that
   * name is what an author usually meant, so its own path is offered. A host
   * that wires no {@link AnalyticsServiceConfig.sourceFieldMeta}, or cannot
   * answer for the field, is not judged.
   */
  private assertFilterFieldStored(cube: Cube, member: string, object: string, field: string): void {
    const type = this.sourceFieldMeta?.(object, field)?.type;
    if (!type || !isVirtualSearchField({ type })) return;
    const key = authoredFilterKey(member, field);
    const namesake = key === member ? undefined : cube.dimensions[key]?.sql;
    const err = invalidMemberError(
      `Filter member '${key}' on cube '${cube.name}' filters on '${field}', a virtual ${type} field on '${object}' — ` +
        `a ${type} value is computed on read, so no driver materialises a column to filter on. The query was NOT run. ` +
        (typeof namesake === 'string'
          ? `A dimension is also named '${key}', but a filter key names the object's field first. To filter by the ` +
            `dimension, write its path '${namesake.trim()}', or rename the dimension and filter by the new name. To filter ` +
            `by the ${type}, denormalise`
          : 'Denormalise') +
        ` the value onto '${object}' (a stored field, written when the source changes) and filter that.`,
      { member: key, param: 'where', cube: cube.name },
    ) as Error & { field?: string; object?: string };
    err.field = field;
    err.object = object;
    throw err;
  }

  /**
   * [#3867] Gate on the cube auto-inference path: a name with no registered
   * Cube may only be inferred into one if it is a registered object.
   *
   * Rejects with `status: 404` / `code: 'CUBE_NOT_FOUND'` so the HTTP boundary
   * answers "no such cube" instead of letting the name reach the driver as a
   * table and surfacing whatever the driver says about it. The refusal is
   * `cubeNotFoundError`, shared byte for byte with the hidden-cube refusal, and
   * its message names every way the request could be made valid, because to
   * the caller they are deliberately indistinguishable: register a Cube,
   * register the object, or remove a `public: false` that hides the cube.
   *
   * Skips when `isRegisteredObject` was not supplied — see the config field's
   * doc for why that tier is a deliberate stand-down and not a hole.
   */
  private assertInferableCube(name: string): void {
    const isRegisteredObject = this.isRegisteredObject;
    if (!isRegisteredObject) {
      if (!this.warnedNoObjectRegistry) {
        this.warnedNoObjectRegistry = true;
        this.logger.warn(
          '[Analytics] no object-registry hook configured — the cube-inference existence gate, ' +
            'which answers 404 CUBE_NOT_FOUND for a name that is neither a registered cube nor a ' +
            'registered object, is INACTIVE for this service; an unregistered cube name reaches the ' +
            'driver as a raw table name.',
        );
      }
      return;
    }
    if (isRegisteredObject(name)) return;
    // The SAME refusal a hidden cube gets (`assertCubePublic`): a caller must
    // not be able to tell "hidden" from "absent" (`cube-visibility.ts`).
    throw cubeNotFoundError(name);
  }

  /** Build a minimal Cube from the fields referenced by an AnalyticsQuery. */
  private inferCubeFromQuery(query: AnalyticsQuery): Cube {
    const cubeName = query.cube!;
    const measures: Record<string, any> = {};
    const dimensions: Record<string, any> = {};

    // [#5739] Strip the `<cube>.` QUALIFIER, and nothing else.
    //
    // The predecessor (`stripPrefix`) dropped the first segment of ANY dotted
    // member, which conflated two different facts wearing the same punctuation:
    //
    //   `deal.stage`   — the canonical analytics QUALIFIER. `getMeta` hands
    //                    members out cube-prefixed and callers echo them back,
    //                    so the prefix is noise and stripping it is right.
    //   `owner.region` — a relation TRAVERSAL. Stripping it minted
    //                    `dimensions.region = {sql: 'region'}`, a BASE-TABLE
    //                    column, and `lookupMember`'s "plain second-segment"
    //                    tier then found it BEFORE its synthetic-traversal tier
    //                    could hand the dotted path to the JOIN machinery. Where
    //                    the base table happened to carry a same-named column
    //                    that filtered/grouped the WRONG column with no error to
    //                    read; where it did not, the 400 named `region` for a
    //                    caller who wrote `owner.region`.
    //
    // Only the first is a qualifier, and only the first is stripped. Everything
    // else is minted VERBATIM (`{sql: 'owner.region'}`), which is precisely what
    // `lookupMember`'s synthetic tier already hands the strategies for an
    // undeclared dotted member — so the ad-hoc path now compiles the traversal
    // the array `where` spelling has compiled all along, and the two spellings
    // converge instead of disagreeing. Maintainer ruling, 2026-08-06 (#5739).
    //
    // Scope: this governs the DIMENSION-shaped mints (`dimensions`, the
    // `where`'s field keys, `timeDimensions`), which SERVE a traversal. The
    // measure mint applies the same qualifier rule but ends the other way —
    // `mintableMeasureKey` refuses a non-qualifier dot outright, because the
    // measure side has no traversal to serve (#5918, and the loop below).
    const stripCubeQualifier = (m: string): string => {
      const dot = m.indexOf('.');
      if (dot < 0) return m;
      return m.slice(0, dot) === cubeName ? m.slice(dot + 1) : m;
    };

    // Always provide a default `count` measure. Every member minted below is
    // filed under its KEY with no inner `name` — the record key IS the member's
    // name (#20300 retired the inner copy, ADR-0049 enforce-or-remove).
    measures.count = { label: 'Count', type: 'count', sql: '*' };

    for (const m of query.measures || []) {
      // [#5918] MEASURES no longer take the blanket strip #5739 left them with.
      // That strip cast `owner.region_count_distinct` onto the BASE `region`
      // column — silently where the object had one, and as a #4437 400 naming
      // the stripped tail where it did not. Neither is the caller's query.
      //
      // The ruling here is NOT #5739's (mint the traversal verbatim): measures
      // have no traversal tier to converge on, so there is nothing correct to
      // converge to. It is a loud refusal instead — see `mintableMeasureKey`,
      // which owns the rule and the envelope, and which the augmentation mint in
      // `ensureCube` shares so the same spelling gets the same answer on a warm
      // registry. Maintainer ruling, 2026-08-07 (#5918).
      const key = mintableMeasureKey(m, cubeName);
      if (measures[key]) continue;
      // [#21437] Same mint rule as `ensureCube`'s loop: a source that names no
      // field is refused here, before the cube is built.
      const inferred = inferMeasure(key, { member: m, cube: cubeName });
      measures[key] = inferred;
    }

    for (const d of query.dimensions || []) {
      const key = stripCubeQualifier(d);
      if (dimensions[key]) continue;
      dimensions[key] = { label: key, type: 'string', sql: key };
    }

    // The `where`'s field keys seed dimensions too. LOWER FIRST, then read keys:
    // the rule this bag has always followed is "the `where`'s own top-level keys
    // are field names", and the only reason an ARRAY `where` was skipped here is
    // that it was not a filter when the code was written.
    //
    // [#5353] The `!Array.isArray(query.where)` guard this replaces predates
    // #5334. Since #5334 an array `where` IS a filter — lowered by
    // `lowerAnalyticsWhere` and compiling to a byte-identical predicate — so
    // skipping it meant ONE filter, spelled two ways, minted two different
    // cubes: `{stage: 'won'}` seeded `dimensions.stage`, `[['stage','=','won']]`
    // seeded nothing. Lowering first makes the spelling stop mattering, which is
    // the same fix #5334 applied one layer down.
    let lowered: Record<string, unknown> | null = null;
    try {
      lowered = lowerAnalyticsWhere(query);
    } catch {
      // A `where` the lowering REFUSES (an unlowerable array) is not judged
      // here — the same stand-down `assertWhereFields` makes, for the same
      // reason: that refusal already happens in the strategy with an
      // `INVALID_FILTER`/400 envelope (#5352/#5367), and raising it from
      // `ensureCube` instead would move the answer's geography and would newly
      // refuse the draft-preview path, whose `matchesWhere` never consults the
      // normalizer at all. A cube minted without those keys is exactly what a
      // query that is about to be refused needs.
    }
    if (lowered) {
      // `conjunctFieldKeys` descends `$and` — which the LOWERING introduces for a
      // flat array (`[[a,…],[b,…]]` → `{$and: [{a…},{b…}]}`) — and not `$or` /
      // `$not`, which contribute no key on either spelling. Deliberately NOT
      // `collectFilterLeaves`: the leaves answer "what does the compiled
      // predicate BIND", this bag answers "what may a caller NAME", and the two
      // genuinely differ — `{stage: {$in: []}}` lowers to the boolean constant
      // FALSE, binding nothing while still naming `stage`.
      for (const key of conjunctFieldKeys(lowered)) {
        // [#5739] Dotted keys ride this loop too, and that is the FOLD #5353 left
        // for this issue. Until the ruling, a dotted key was skipped here and
        // re-minted from the RAW object `where` by a separate residue loop —
        // stripped to its tail, so one filter got one answer per spelling: the
        // object spelling mis-cast `owner.region` to base `region`, the array
        // spelling minted nothing and compiled the traversal. One loop over the
        // LOWERED condition mints both spellings identically, and
        // `stripCubeQualifier` keeps them a traversal instead of a base column,
        // so the cube AND the compiled SQL now match on either spelling.
        const minted = stripCubeQualifier(key);
        if (dimensions[minted] || measures[minted]) continue;
        dimensions[minted] = { label: minted, type: 'string', sql: minted };
      }
    }

    for (const td of query.timeDimensions || []) {
      const key = stripCubeQualifier(td.dimension);
      if (dimensions[key]) continue;
      dimensions[key] = {
        label: key, type: 'time', sql: key,
        granularities: ['day', 'week', 'month', 'quarter', 'year'],
      };
    }

    return {
      name: cubeName,
      title: cubeName,
      sql: cubeName,
      measures,
      dimensions,
      // Visible, and moot: this cube lives only in the request that minted it
      // and is never registered (#20381), so no visibility verdict ever reads
      // it — `getMeta` never sees it, and `assertCubePublic` runs before it
      // exists. Kept as the literal the platform's own mints share.
      public: true,
    };
  }

  /**
   * Walk the strategy chain and return the first strategy that can handle the
   * query. `skip` excludes strategies that already proved incapable at
   * execution time (see {@link query}'s RAW_SQL_UNSUPPORTED fallback).
   */
  private resolveStrategy(
    query: AnalyticsQuery,
    ctx: StrategyContext,
    skip?: Set<AnalyticsStrategy>,
  ): AnalyticsStrategy {
    for (const strategy of this.strategies) {
      if (skip?.has(strategy)) continue;
      if (strategy.canHandle(query, ctx)) {
        return strategy;
      }
    }
    // [#7598] Name the one decline that is about the QUERY rather than about
    // the deployment. Since the 2026-08-12 ruling `NativeSQLStrategy` declines
    // a cross-field `{ $field }` comparison so it routes to the engine path —
    // so a host advertising `nativeSql` WITHOUT an aggregate bridge now reaches
    // this exit for a filter it used to (wrongly) compile. The bare message
    // below would send that operator off to check their driver configuration,
    // which is not the problem: every other query on that cube still works.
    //
    // Reachability, measured: NOT from `AnalyticsServicePlugin`, whose default
    // `queryCapabilities` derives BOTH flags from the bridges it wired
    // (`objectqlAggregate: !!executeAggregate`) and auto-wires the aggregate
    // bridge from the engine — so a real deployment that has `nativeSql` has
    // `objectqlAggregate` too. Reachable only from a host that overrides
    // `queryCapabilities` by hand. Cheap to say, and the alternative is a dead
    // end that reads like a misconfiguration.
    const crossField = findCrossFieldComparand(lowerAnalyticsWhereQuietly(query));
    // [#20887] …and the second such decline: the nested-relation form, which
    // `NativeSQLStrategy` routes to the engine path for the same reason.
    const nested = crossField ? null : findNestedRelationCondition(lowerAnalyticsWhereQuietly(query));
    throw new Error(
      `[Analytics] No strategy can handle query for cube "${query.cube}". ` +
      `Checked: ${this.strategies.map(s => s.name).join(', ')}${skip?.size ? ` (skipped at runtime: ${[...skip].map((s) => s.name).join(', ')})` : ''}. ` +
      (crossField
        ? `This query's filter compares against the field reference ` +
          `{ "$field": "${crossField.ref}" } under "${crossField.op}" on "${crossField.field}", and ` +
          `NativeSQLStrategy DECLINES a cross-field comparison so that it routes to the ObjectQL ` +
          `engine path — whose driver compiles it and enforces the cross-field rules (declared ` +
          `same-table columns only, never the tenant-isolation column, one comparison class) with ` +
          `metadata it owns, so those rules are enforced in one place, next to the metadata they ` +
          `read. No such path is configured here, so the capability is unavailable on this ` +
          `deployment: supply an \`executeAggregate\` bridge (the plugin auto-wires one from the ` +
          `engine), or compare against a literal value. Every other query on this cube is ` +
          `unaffected. `
        : '') +
      (nested
        ? `This query's filter carries a nested-relation condition on "${nested.field}" ` +
          `({ "${nested.field}": { … } }), and NativeSQLStrategy DECLINES it so that it routes to the ` +
          `ObjectQL engine path — the engine reads the related object as the caller, with that ` +
          `object's field permissions and a cap. No such path is configured here: supply an ` +
          `\`executeAggregate\` bridge (the plugin auto-wires one from the engine), or match ` +
          `"${nested.field}" against ids you hold ({ "${nested.field}": { "$in": [ID, …] } }). Every ` +
          `other query on this cube is unaffected. `
        : '') +
      'Ensure a compatible driver is configured or a fallback service is registered.',
    );
  }
}

/**
 * [#7598] A query's `where`, lowered — the same input the strategies scan, so
 * the diagnostic above describes the filter the decline actually saw.
 *
 * Quiet by construction: a `where` that cannot even be lowered is refused
 * downstream with its own message and envelope, and there is no reference to
 * find in one that does not lower.
 */
function lowerAnalyticsWhereQuietly(query: AnalyticsQuery): unknown {
  try {
    return lowerAnalyticsWhere(query);
  } catch {
    return null;
  }
}

/**
 * [#5918] The `cube.measures` KEY a request's `measures` entry may be MINTED
 * under — or a loud refusal when the entry is a dotted member.
 *
 * Two mint sites feed {@link inferMeasure}, and both go through here: the
 * ad-hoc mint in {@link AnalyticsService.inferCubeFromQuery} (no cube
 * registered) and the suffix-augmentation loop in
 * {@link AnalyticsService.ensureCube} (a cube exists but does not declare the
 * measure). They are the same act — inventing a Metric out of a request
 * spelling — so they must judge the spelling the same way.
 *
 * ## What is refused, and why it is a refusal rather than a traversal
 *
 * A `<cube>.` QUALIFIER is stripped, exactly as `inferCubeFromQuery`'s
 * `stripCubeQualifier` does for the dimension-shaped mints (#5739): `getMeta`
 * hands members out cube-prefixed and
 * callers echo them back, so that prefix is noise. **Every other dot is
 * refused.** The predecessor dropped the first segment of ANY dotted member,
 * which meant `owner.region_count_distinct` minted
 * `measures.region_count_distinct = {type:'count_distinct', sql:'region'}` — the
 * BASE table's own `region` column — and then:
 *
 * ```
 * NativeSQL → SELECT COUNT(DISTINCT region) AS "owner.region_count_distinct" FROM "crm_account"
 * ObjectQL  → aggregations: [{field:'region', method:'count_distinct', alias:'owner.region_count_distinct'}]
 * ```
 *
 * No JOIN, no error, and a response column LABELLED with a relation attribute
 * whose number came from the base table — a wrong answer the caller cannot see
 * (measured on `origin/main` `01faeb13a`). Where the base object had no
 * same-named column it degraded instead to #4437's `400 INVALID_FIELD` naming
 * the STRIPPED tail (`Measure 'owner.score_sum' … aggregates field 'score'`) —
 * honest about what reached SQL, but naming a string the caller never wrote.
 *
 * #5739 fixed the same punctuation on the three DIMENSION-shaped mints by
 * minting the traversal verbatim, and that ruling deliberately does NOT carry
 * over here: `lookupMember`'s synthetic relation-traversal tier is
 * dimension-only (`if (kind === 'dimension')`), so a dotted measure has no
 * correct traversal answer to converge on. Minting it verbatim would only
 * re-route it into ObjectQL's `cannot evaluate a cross-object measure` — which
 * would be the wrong diagnosis for a plain typo like `total.sum`. Maintainer
 * ruling, 2026-08-07 (#5918, option 3): refuse the dotted measure LOUDLY, with
 * the caller's own spelling in the envelope. A genuine traversal measure
 * (`SUM("owner"."amount")` + LEFT JOIN) would be a capability with its own
 * justification, not a side effect of a strip.
 *
 * The refusal deliberately reaches BOTH the typo (`total.sum`) and the genuine
 * traversal intent (`owner.amount_sum`): the two are lexically indistinguishable
 * on this path, and telling them apart would need field metadata the ad-hoc
 * path does not have (`getObjectFieldNames` answers names, not types or
 * relation targets). One honest 400 for both beats a metadata capability nobody
 * has asked for.
 *
 * A measure the cube DECLARES under a dotted key is not this function's
 * business — it was authored, not minted, and `lookupMember` resolves it by
 * direct hit. Both call sites check that first.
 */
function mintableMeasureKey(member: string, cubeName: string): string {
  const dot = member.indexOf('.');
  if (dot < 0) return member;
  if (member.slice(0, dot) === cubeName) return member.slice(dot + 1);

  throw invalidMemberError(
    `[Analytics] Measure '${member}' on cube '${cubeName}' is a DOTTED member, and ` +
      `measures do not traverse relationships — only dimensions do — so there is no ` +
      `related column for this to aggregate. Before this refusal the prefix was silently ` +
      `dropped, so the aggregate ran against '${cubeName}' itself while the result ` +
      `column kept the label '${member}'. Aggregate one of the object's OWN fields ` +
      `instead ('<field>_sum' / '_avg' / '_min' / '_max' / '_count_distinct'), or ` +
      `declare a Cube whose measure names the related column in its own 'sql'. The ` +
      `only dot a measure may carry is the '${cubeName}.' qualifier.`,
    { member, param: 'measures', cube: cubeName },
  );
}

/**
 * [#46609] `query` in the zone it names, else its caller's: the default
 * `DatasetExecutor` gives a dataset's selection. Filled in once, before a
 * strategy sees the query, because the strategies read `query.timezone` for
 * the bucket labels, the preset windows and the printed statement, and the
 * filter's days are already the context's. With neither, the zone stays
 * absent and every reader is on UTC.
 */
function inContextZone(query: AnalyticsQuery, context: ExecutionContext | undefined): AnalyticsQuery {
  const timezone = query.timezone || context?.timezone;
  return timezone && timezone !== query.timezone ? { ...query, timezone } : query;
}

/**
 * [#28555] The cube the draft-preview evaluator reads for `query`: `cube`, plus
 * an entry under each requested dimension or time-dimension SPELLING that
 * resolves to a differently-keyed declared dimension ({@link declaredMemberEntry},
 * the strategies' resolution), carrying that dimension.
 *
 * The evaluator reads a dimension's column as `cube.dimensions[name]?.sql ??
 * name`, by the name as requested, so `<object>.region` and `<cube>.region`,
 * which both live strategies resolve to the declared `region`, read the row
 * key `'<object>.region'`, found nothing and grouped every row under one
 * `null` (measured on `0b6a52e8`). Only the evaluator reads this cube; every
 * gate keeps reading `cube`.
 */
function previewEvaluationCube(query: AnalyticsQuery, cube: Cube): Cube {
  const aliases: Record<string, Cube['dimensions'][string]> = {};
  const spellings = [...(query.dimensions ?? []), ...(query.timeDimensions ?? []).map((td) => td?.dimension)];
  for (const member of spellings) {
    if (typeof member !== 'string' || cube.dimensions[member]) continue;
    const entry = declaredMemberEntry(cube, member, 'dimension');
    if (entry && entry.key !== member) aliases[member] = cube.dimensions[entry.key];
  }
  return Object.keys(aliases).length > 0 ? { ...cube, dimensions: { ...cube.dimensions, ...aliases } } : cube;
}

/**
 * [#28691] The column each `where` member resolves to, for every member
 * spelled other than its column, which the draft-preview evaluator matches
 * against the drafted rows (they carry columns). `OBJECT.region`,
 * `CUBE.region` and a dataset dimension `zone` over `region` all read
 * `region`, as both live strategies read them. Measured before: each matched
 * no drafted row (`[]`, or under an `$or` only the other arm's rows) where
 * both live faces served the rows.
 *
 * The leaves are read with the reader the strategies compile with
 * (`normalizeAnalyticsFilterTree` + `collectFilterLeaves`, as
 * {@link relationshipMembers} reads them), and each is resolved by
 * {@link declaredMemberEntry}'s `'any'` arm, the strategies' filter-member
 * lookup. A member that resolves to no declared entry IS a column, read as
 * written; one that resolves to a relationship path was refused before the
 * evaluator runs ({@link AnalyticsService.assertPreviewJoinsNothing}).
 *
 * A member that resolves to neither (a `count` over `'*'`) reads no column of a
 * drafted row. It is refused, never left out: the evaluator reads a member from
 * the column listed here and from nowhere else.
 */
function previewWhereColumns(query: AnalyticsQuery, cube: Cube): Record<string, string> {
  const out: Record<string, string> = {};
  for (const member of whereLeafMembers((query as { where?: unknown }).where)) {
    if (out[member] !== undefined) continue;
    const entry = declaredMemberEntry(cube, member, 'any');
    if (!entry) continue;
    const column = typeof entry.sql === 'string' ? entry.sql.trim() : '';
    if (!BARE_IDENTIFIER.test(column)) {
      throw invalidMemberError(
        `Filter member '${member}' on cube '${cube.name}' names a member that reads no single column, so the draft ` +
          `preview has no drafted value to compare. Filter on one of the object's fields instead.`,
        { member, param: 'where', cube: cube.name },
      );
    }
    if (column !== member) out[member] = column;
  }
  return out;
}

/**
 * [#28172] The measures `measures` names that `cube` (registered as
 * `cubeName`) does not declare, minted
 * the way {@link AnalyticsService.ensureCube} mints them for the strategies:
 * {@link mintableMeasureKey}'s qualifier rule, then {@link inferMeasure}'s
 * suffix convention, keyed by the minted key. A declared measure, a declared
 * dotted key and a dataset duration measure (declared beside the cube, #25778)
 * are never minted. Empty when every measure is declared.
 *
 * One loop for both faces that answer a dataset query. The draft preview used
 * to read an undeclared measure as `count(*)`, so `amount_sum` read the row
 * count where the live faces read `SUM(amount)`, and a misspelled `nope` read
 * the row count where they refuse it — {@link AnalyticsService.assertMeasureFields}
 * judges what this returns, on both.
 */
function mintCallerMeasures(
  measures: readonly string[] | undefined,
  cube: Cube,
  cubeName: string,
  durations: Readonly<Record<string, DurationMeasureSpec>> | undefined,
): Record<string, ReturnType<typeof inferMeasure>> {
  const minted: Record<string, ReturnType<typeof inferMeasure>> = {};
  for (const m of measures ?? []) {
    if (cube.measures[m] || minted[m]) continue;
    if (durationMeasureIn(durations, m, cubeName)) continue;
    const key = mintableMeasureKey(m, cubeName);
    if (cube.measures[key] || minted[key]) continue;
    // [#21437] A spelling whose source names no field (`_sum`, `*`) is
    // refused by the mint itself, naming `m` as the request spelled it.
    minted[key] = inferMeasure(key, { member: m, cube: cubeName });
  }
  return minted;
}

/**
 * [#30526] What the selected measure `m` aggregates on `compiled`, resolved the
 * way the queries resolved it — the input `measureDrillScopes` reads
 * (`drill-scope.ts`): a derived measure by name, bare or `<cube>.`-qualified; a
 * duration measure through {@link durationMeasureIn}; a declared cube measure
 * through {@link scopedMeasureKey}; and an undeclared one through
 * {@link mintCallerMeasures}, the mint `ensureCube` ran for the query.
 * `undefined` when none of them answers.
 */
function datasetMeasureSource(compiled: CompiledDataset, m: string): MeasureSource | undefined {
  const cubeName = compiled.cube.name;
  if (compiled.derived.some((d) => d.name === m || `${cubeName}.${d.name}` === m)) return { kind: 'derived' };
  const duration = durationMeasureIn(compiled.durations, m, cubeName);
  if (duration) return { kind: 'duration', from: duration.from, to: duration.to };
  const key = scopedMeasureKey(compiled.cube.measures, m, cubeName);
  const metric = key !== undefined
    ? compiled.cube.measures[key]
    : mintCallerMeasures([m], compiled.cube, cubeName, compiled.durations)[mintableMeasureKey(m, cubeName)];
  const sql = typeof metric?.sql === 'string' ? metric.sql.trim() : '';
  if (!sql) return undefined;
  return sql === '*' ? { kind: 'rows' } : { kind: 'field', field: sql };
}

/**
 * The aggregation suffixes {@link inferMeasure} strips, in the order it tries
 * them — the ONE list. `_count_distinct` precedes the shorter suffixes so the
 * longest spelling wins. Exported (not from the package index) for the
 * enumeration pin `__tests__/caller-measure-no-field-door.test.ts`, which
 * iterates this list rather than restating it, so a suffix added here is
 * pinned on arrival.
 */
export const INFERRED_MEASURE_SUFFIXES: ReadonlyArray<
  readonly [suffix: string, type: 'sum' | 'avg' | 'min' | 'max' | 'count_distinct']
> = [
  ['_count_distinct', 'count_distinct'],
  ['_sum', 'sum'],
  ['_avg', 'avg'],
  ['_average', 'avg'],
  ['_min', 'min'],
  ['_max', 'max'],
];

/**
 * Infer a Metric definition from a measure key name.
 *
 * Recognised suffix conventions (matches dashboard widget translators that
 * emit measures like `<field>_sum`, `<field>_avg`):
 *
 * | Suffix             | Aggregation     |
 * |:-------------------|:----------------|
 * | `count`            | `count(*)`      |
 * | `_sum`             | `sum(field)`    |
 * | `_avg` / `_average`| `avg(field)`   |
 * | `_min`             | `min(field)`    |
 * | `_max`             | `max(field)`    |
 * | `_count_distinct`  | `count(distinct field)` |
 *
 * Anything else is treated as a `sum(<key>)` — best-effort default for an
 * unknown numeric measure.
 *
 * ## The source must name a field (#21437)
 *
 * The bare `count` is the ONE spelling that mints the row wildcard `'*'`, and
 * it mints it under `count`. Every other spelling's source — the part before
 * the suffix, or the whole key when no suffix matches — must name a field, so
 * a source that is EMPTY (`_sum`, `''`) or the row wildcard itself (`*`,
 * `*_sum`) is refused here, `INVALID_FIELD` / 400 naming the member as the
 * request spelled it, before any statement is built. The predecessor minted
 * `'*'` for an empty prefix (`key.slice(…) || '*'`) and minted `*` / `''`
 * verbatim, so `SUM(*)` / `AVG(*)` / `COUNT(DISTINCT *)` / `SUM()` reached the
 * database and the door answered `500 DATABASE_ERROR` on both strategies
 * (measured on `origin/main` `713b0fa76`).
 *
 * That is why {@link AnalyticsService.assertCallerMembersResolvable}'s `'*'`
 * pass-through decides nothing about aggregates: a `'*'` this function returns
 * comes with `count`, by construction — and the enumeration pin asserts it
 * over every caller spelling it generates. Authored members are never minted
 * here; #21409 refuses a non-`count` `'*'` on them at parse.
 *
 * `spelling` is the request's own entry (`member`, any `<cube>.` qualifier
 * included) and the cube it names — what the refusal reports.
 */
export function inferMeasure(
  key: string,
  spelling: { member: string; cube: string },
): { label: string; type: 'count' | 'sum' | 'avg' | 'min' | 'max' | 'count_distinct'; sql: string } {
  // No inner `name`: the caller files the result under `key`, and the record
  // key IS the measure's name (#20300 retired the inner copy).
  if (key === 'count') {
    return { label: 'Count', type: 'count', sql: '*' };
  }
  const matched = INFERRED_MEASURE_SUFFIXES.find(([suffix]) => key.endsWith(suffix));
  const type = matched ? matched[1] : 'sum';
  const source = matched ? key.slice(0, -matched[0].length) : key;
  if (source === '' || source === '*') {
    throw measureNamesNoFieldError(spelling, source, type, matched?.[0]);
  }
  return { label: key, type, sql: source };
}

/**
 * [#21437] The refusal {@link inferMeasure} raises for a caller-named measure
 * whose source names no field. The envelope is the mint's own — the
 * constructor #5918's dotted-measure refusal uses: `INVALID_FIELD` / 400 with
 * `member` / `param` / `cube`, the code and status the missing-field refusal
 * (`assertMeasureFields`, #4437) answers. It carries no `field`, because there
 * is no field to name.
 */
function measureNamesNoFieldError(
  spelling: { member: string; cube: string },
  source: string,
  type: string,
  suffix: string | undefined,
): Error {
  const why =
    source === '*'
      ? `it aggregates the row wildcard '*' under '${type}', and only a count reads '*'`
      : suffix
        ? `nothing precedes the suffix '${suffix}'`
        : spelling.member === ''
          ? 'the spelling is empty'
          : `nothing follows the '${spelling.cube}.' qualifier`;
  const suffixes = INFERRED_MEASURE_SUFFIXES.map(([s]) => `'${s}'`).join(' / ');
  return invalidMemberError(
    `[Analytics] Measure '${spelling.member}' on cube '${spelling.cube}' names no field to ` +
      `aggregate: ${why}. A measure the cube does not declare is either 'count', which ` +
      `counts rows, or one of the object's OWN field names followed by an aggregation ` +
      `suffix (${suffixes}), so the sum of 'amount' is 'amount_sum'. Ask for 'count' to ` +
      `count rows, or put the field's name before the suffix.`,
    { member: spelling.member, param: 'measures', cube: spelling.cube },
  );
}

/**
 * [#21156] The `sql` {@link inferMeasure} would mint for a caller-named measure
 * — the text that reaches the aggregate position — or `null` for a dotted
 * non-qualifier measure, which {@link mintableMeasureKey} / #5918 refuses in
 * {@link AnalyticsService.ensureCube} ahead of the member-shape gate. Mirrors
 * `mintableMeasureKey`'s qualifier strip WITHOUT its throw (that refusal has
 * already happened), then reads {@link inferMeasure}'s source. The gate judges
 * whether the result is a column reference.
 *
 * [#21437] Exported (not from the package index) so the enumeration pin can
 * assert what this gate input carries: a `'*'` only for a spelling that
 * reduces to `count`. A spelling whose source names no field throws
 * {@link inferMeasure}'s refusal here too, though `ensureCube` has refused it
 * at the mint before the gate runs.
 */
export function inferredCallerMeasureSql(measure: string, cubeName: string): string | null {
  let key = measure;
  const dot = measure.indexOf('.');
  if (dot >= 0) {
    if (measure.slice(0, dot) === cubeName) key = measure.slice(dot + 1);
    else return null;
  }
  return inferMeasure(key, { member: measure, cube: cubeName }).sql;
}

/**
 * [#29364] The service's date-bucket door (`dataset-date-bucket-door.ts`) in
 * front of the delegated service, on both the query and the dry run.
 *
 * The delegate (`MemoryAnalyticsService` is the in-repo one) folds a bucketed
 * time dimension itself and reads no field type, so on `origin/main` `aca58cdb`
 * a month bucket over a `formula` answered 200 with one `null` group holding
 * every row, and over a `text` column one `null` group beside whatever text
 * happened to parse as a date — while the engine face refused both. It is
 * judged here with the keys the ObjectQL strategy's direct path would build
 * and the context's `declaredFieldType` (the host's `sourceFieldMeta`), so this
 * face answers the engine's refusal field for field. A host that wired no
 * field types is not judged, as on the preview and the dry run.
 *
 * Reached by no shipped composition (the auto-mounted plugin always bridges
 * `executeAggregate`, so every bucketed query goes to the engine); reached by
 * a host composing `new AnalyticsService({ fallbackService })`, or a
 * `queryCapabilities` override with `objectqlAggregate: false`.
 *
 * [#29304] The storage-axis door (`assertDatasetGroupTargetsStored`) runs
 * first, on the same keys: a key of any form over a virtual (`formula`) field
 * is refused as the engine refuses it.
 */
function assertDelegatedDateBucketsTemporal(query: AnalyticsQuery, ctx: StrategyContext): void {
  const cube = ctx.getCube(query.cube!);
  if (!cube) return;
  const object = aggregateObjectOf(cube);
  const groupBy = aggregateGroupKeys(query, cube);
  const declaredType = (field: string) => (ctx as DatasetScopedStrategyContext).declaredFieldType?.(object, field);
  // [#29304] A key of any form over a virtual field first, as the engine.
  assertDatasetGroupTargetsStored(object, groupBy, declaredType);
  assertDatasetDateBucketsTemporal(object, groupBy, declaredType);
}

/**
 * FallbackDelegateStrategy — Internal strategy for fallback service delegation.
 *
 * Automatically added to the strategy chain when `fallbackService` is configured.
 * Not exported — consumers who need explicit in-memory support should use
 * `InMemoryStrategy` from `@objectstack/driver-memory`.
 */
class FallbackDelegateStrategy implements AnalyticsStrategy {
  readonly name = 'FallbackDelegateStrategy';
  readonly priority = 30;

  canHandle(query: AnalyticsQuery, ctx: StrategyContext): boolean {
    if (!query.cube) return false;
    return !!ctx.fallbackService;
  }

  async execute(query: AnalyticsQuery, ctx: StrategyContext): Promise<AnalyticsResult> {
    assertDelegatedDateBucketsTemporal(query, ctx);
    return ctx.fallbackService!.query(query);
  }

  async generateSql(query: AnalyticsQuery, ctx: StrategyContext): Promise<{ sql: string; params: unknown[] }> {
    assertDelegatedDateBucketsTemporal(query, ctx);
    if (ctx.fallbackService?.generateSql) {
      return ctx.fallbackService.generateSql(query);
    }
    return {
      sql: `-- FallbackDelegateStrategy: SQL generation not supported for cube "${query.cube}"`,
      params: [],
    };
  }
}
