// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#25522 cut 20] Three bodies of the `ObjectQL` query-lowering stage, the
 * head of the "Data Access Methods" section: `resolveWhereTokens` (every read
 * verb's filter-position stage: resolve the placeholders, then lower),
 * `lowerRelationConditions` (the nested-relation step, which reads the related
 * object as the caller) and `resolveSearchQueryableFields` (the fields a
 * `search` may scan for the caller), moved out of `engine.ts`.
 *
 * A MOVE, not a redesign. Each exported function below is the body of the
 * `ObjectQL` method of the same name as it stood, re-indented one level and
 * otherwise unedited. Each method's docblock stays on the method in
 * `engine.ts`, which is still the contract.
 *
 * ## How the moved bodies reach the class
 *
 * The shape #23050 set for `rest-server.ts`, applied as
 * `engine-count-aggregate.ts` applies it. The class keeps each method with
 * name, modifiers, signature, docblock and position; its body becomes one
 * literal of exactly the {@link QueryLoweringHost} members it reads, plus a
 * `.call`. The fields read (`_registry`, `relatedSchemaOf`) go as GETTERS, so
 * each read happens when the body makes it, as it did; no body assigns a
 * field. The methods called (`resolveRelateThenLowerWhere`, `find`) go as
 * late-bound closures over the instance, so a double or spy set on the engine
 * is still the one a call reaches.
 *
 * `resolveSearchQueryableFields` reads one more member: the engine's
 * {@link SECURITY_SERVICE_SOURCE_SLOT}, a symbol-keyed slot the kernel sets on
 * the instance and the class does not declare. It goes as a getter too, keyed
 * by the same symbol, so the body still reads the slot at use and never a
 * copy; its type is `unknown`, the type the body reads it as.
 *
 * The rest of the stage stays in the class: `resolveRelateThenLowerWhere`,
 * `withResolvedWhere` and `expandSearchOnOptions` are bodies no longer than
 * the host literal that would replace them, and `expandSearchOnAst` and
 * `fillQueryAstDefaults` are named as `engine.ts#…` producers in
 * `packages/spec/liveness/` (the first by `docs/qa/` too).
 *
 * ## Module helpers
 *
 * `resolveWhereTokens` reads `resolveThenLowerWhere` and
 * `lowerRelationConditions` reads `relationSitesOf`; `aggregate` and the
 * `where` admission judge read them too. One home each: they stay declared in
 * `engine.ts`, exported in place, and are imported here, never copied.
 * `SECURITY_SERVICE_SOURCE_SLOT` was already exported. Nothing re-exports any
 * of them from the package entry, so the published surface does not move.
 *
 * That import is a run-time module cycle (`engine.ts` imports this module,
 * this module imports `engine.ts`). Nothing here runs at module evaluation,
 * only declarations, and the helpers are read only when a body runs, after
 * both modules have evaluated. `engine.ts` imports this module after every
 * module this one imports, so the evaluation order of every module is what it
 * was. The published build bundles both files into one, where the cycle does
 * not exist.
 *
 * [#30053 codemod] A PRIVATE method's docblock has since moved here,
 * onto its function (`--hand-docs`, split by #30415),
 * and the class keeps none for it; a public or protected method's docblock
 * stays on the class, the contract, and its function keeps the placeholder.
 */

import type { FilterCondition, FilterLoweringOptions, QueryAST, ReadableIds } from '@objectstack/spec/data';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { ISecurityService } from '@objectstack/spec/contracts';
import { assertHavingResolvedTemporalTokensInRange } from './temporal-comparand-door.js';
import { mapRelationConditions } from './number-comparand-declared-type-door.js';
import {
  lowerRelationSite,
  RELATION_FILTER_ID_CAP,
  relationFilterCapError,
  relationReadDriverRefusal,
  SEMI_JOIN_READ_VERBS,
  type RelationReplacement,
} from './relation-filter-lowering.js';
import {
  driverCompilesReadableIdsLeaf,
  driverNameOf,
  planRelationSemiJoinLeaf,
  readScopeCapError,
  readScopeDriverRefusal,
  RELATION_SCOPE_PLAN,
  type RelationScopePlan,
} from './relation-semi-join.js';
import { objectNotFoundError } from '@objectstack/core';
import type { EngineReadOptions } from './engine-top-level.js';
import { aggregatedRowColumnClasses } from './having-filter.js';
import { completeFilterContext } from './engine-middleware-and-context.js';
import { relationSitesOf, resolveThenLowerWhere, SECURITY_SERVICE_SOURCE_SLOT } from './engine.js';
import type { ObjectQL } from './engine.js';
import type { DeleteAndAggregateHost } from './engine-delete-and-aggregate.js';

/**
 * The `ObjectQL` members the functions below read — every one of them, and no
 * other; each function's `this` is the `Pick` of the members IT reads. Each
 * declared member is typed AS the class member (an indexed access on the
 * class), so a change to a member's type on the class is a change here too,
 * and naming a member the class does not have is a compile error. The one
 * exception is the security-service slot, which the class does not declare
 * (module header). See the module header for which members are getters.
 */
export interface QueryLoweringHost {
  readonly _registry: ObjectQL['_registry'];
  readonly relatedSchemaOf: ObjectQL['relatedSchemaOf'];
  readonly [SECURITY_SERVICE_SOURCE_SLOT]: unknown;
  resolveRelateThenLowerWhere: ObjectQL['resolveRelateThenLowerWhere'];
  /** The engine itself, for the slots it carries. */
  readonly facade: ObjectQL;
  find: ObjectQL['find'];
  /** `relation-semi-join.ts`'s `relationSemiJoinServes`, bound to the engine. */
  relationSemiJoinServes: (object: string, target: string, plansFind?: boolean) => boolean;
  /**
   * [#33876] The driver a read of `object` reaches — the engine's own
   * `getDriver` — read for its `readableIdsLeaf` bit and its name.
   */
  relationReadDriver: (object: string) => { readonly name?: unknown; readonly supports?: unknown } | undefined;
}

/**
 * Expand `{filter-placeholder}` values in a read AST's `where` against the
 * request (framework#3582).
 *
 * Filters travel as JSON, so a time- or user-scoped slice authored in a view,
 * dashboard, related list or REST query writes `'{current_year_start}'` /
 * `'{current_user_id}'` rather than a literal. Until now nothing on the server
 * substituted them: the placeholder reached the driver as a string, compared
 * as text, and matched nothing — an empty grid with no error anywhere.
 *
 * The engine is the right seam because it is the ONE gate every server-side
 * read passes through (REST, SDK, related lists, flow `find_records`, sharing
 * graph reads), so a surface that follows the filter contract works the day it
 * ships instead of waiting for its own resolver. It runs BEFORE the middleware
 * chain so only author-supplied filters are inspected; the RLS/sharing filters
 * injected downstream are built from concrete context values and carry no
 * placeholders.
 *
 * Cheap by construction: {@link resolveFilterTokens} returns the input by
 * reference when the tree holds no placeholder, which is every internal query.
 * An unresolvable placeholder throws (see the resolver's module doc) — the one
 * outcome an author can act on.
 *
 * [#20334] `position` names the AST's filter slot: `where` (every read verb)
 * or `having` (`aggregate`). One resolver for both, so a placeholder reads the
 * same in either position: `{current_year_start}` resolves, and an unknown one
 * is `FILTER_TOKEN_UNKNOWN` / 400. The resolver needs no field type — it walks
 * values, never keys — so a `having` keyed by aggregate aliases resolves as a
 * `where` keyed by fields does.
 *
 * [ADR-0053 D-D1, amended — #5930] …and then LOWERS the position, through
 * {@link resolveThenLowerWhere}: resolution and lowering are one stage, so a
 * verb cannot run one without the other. `lowering` is required for that
 * reason — the position's declared-type reader (`where`: the object's
 * fields; `having`: the aggregated row's columns).
 */
export async function resolveWhereTokens(
  this: Pick<QueryLoweringHost, '_registry' | 'facade' | 'resolveRelateThenLowerWhere'>,
  ast: QueryAST | undefined,
  execCtx: ExecutionContext | undefined,
  lowering: FilterLoweringOptions,
  position: 'where' | 'having' = 'where',
  operation = 'find',
): Promise<void> {
  if (!ast || ast[position] == null) return;
  // [#20157] Through the stage function the judge also calls.
  if (position === 'having') {
    // [#20844] The year range of a resolved date macro, by each aggregated
    // column's class — the reading the `having` temporal door takes. Built
    // only when something resolved.
    const context = await completeFilterContext(this.facade, ast[position], execCtx);
    ast[position] = resolveThenLowerWhere(ast[position], context, lowering, (written, resolved) => {
      const fields = (this._registry.getObject(ast.object) as { fields?: Record<string, unknown> } | undefined)?.fields;
      assertHavingResolvedTemporalTokensInRange(
        ast.object, written, resolved, aggregatedRowColumnClasses(ast.groupBy, ast.aggregations, fields), ast,
      );
    });
    return;
  }
  // [#20802] `where` serves the nested-relation form: resolve, then lower
  // each relation condition (a read of the related object, as the caller),
  // then the shared lowering — {@link resolveRelateThenLowerWhere}.
  ast[position] = await this.resolveRelateThenLowerWhere(
    ast.object, operation, ast[position], execCtx, lowering,
  );
}

/**
 * [#20802] Lower every nested-relation condition in one `where` —
 * `{ owner: { region: 'NA' } }` beneath a relation field — into a filter
 * every driver answers, by READING the related object: the ids of the
 * records the condition matches become `$in` on a single-valued relation, or
 * an `$or` of `$contains` per id on a multi-valued one
 * (`relation-filter-lowering.ts` holds the forms, the cap and the words).
 *
 * **As the caller.** The read is this engine's own `find` on the related
 * object with the caller's execution context — not a driver call and not a
 * system read — so the related object's CRUD gate, row scope and field
 * permissions apply exactly as they do to a direct read of it, and its own
 * doors judge the condition's comparands against its own declarations. A
 * refusal from any of them is the answer, loudly; nothing is swallowed.
 *
 * **A subquery only where it is provably the same read; the id read
 * everywhere else.** On a read verb a single-valued relation's related read
 * may be PLANNED, not run, and its final `where` becomes the scope of a
 * `ReadableIds` leaf the driver compiles into one nested subquery — no id
 * list, no cap — only where that subquery is provably the related read's own
 * statement (`relation-semi-join.ts` names the conditions). In every other
 * case — a multi-valued relation, a write verb's `where`, and each fallback
 * that module names — the ids are read: the read asks for one id more than
 * {@link RELATION_FILTER_ID_CAP}; receiving it, the filter is refused
 * (`INVALID_FILTER` / 400, the two-step route in the words), never run over
 * a cut-off list.
 *
 * **Refused up front on a driver that compiles no semi-join.** [#33876, the
 * maintainer's ruling A on #33626's Q2] A single-valued relation condition on
 * a read verb whose driver lacks the `DriverCapabilities.readableIdsLeaf` bit
 * (MongoDB, OData) is refused before ANY related read is planned or run —
 * every site is judged first — `INVALID_FILTER` / 400, naming the driver and
 * the two-step route (`relationSemiJoinDriverRefusal`). It is not served by
 * the id read: SQL first, and a driver that cannot run the subquery refuses
 * with a stable code rather than keep a slower path built for parity
 * (AGENTS.md Prime Directive #5). A multi-valued relation and a write verb's
 * `where` keep the id read on every driver, as below.
 *
 * Returns `where` by reference when it holds no condition — the common path
 * reads nothing and allocates nothing beyond one walk.
 */
export async function lowerRelationConditions<W>(
  this: Pick<QueryLoweringHost, '_registry' | 'relatedSchemaOf' | 'find' | 'relationSemiJoinServes' | 'relationReadDriver'>,
  object: string,
  operation: string,
  where: W,
  execCtx: ExecutionContext | undefined,
): Promise<W> {
  if (where == null) return where;
  const schema = this._registry.getObject(object);
  const sites = relationSitesOf(object, operation, where, schema, this.relatedSchemaOf);
  if (sites.length === 0) return where;
  const context = `${operation}('${object}')`;
  // [#33876] Judged for every site before any related read is planned or
  // run: on a read verb, a single-valued relation condition needs a driver
  // that compiles the `ReadableIds` leaf, or it is refused here. The
  // admission judge asks the same function (`judgeWhereAdmission`).
  const driverRefusal = relationReadDriverRefusal(object, operation, sites, () => this.relationReadDriver(object));
  if (driverRefusal !== undefined) throw driverRefusal;
  const replacements: RelationReplacement[] = [];
  // The id read the engine has always run for a relation condition: the
  // related object read as the caller, `id` only, one id past the cap.
  const readIds = async (site: (typeof sites)[number]): Promise<unknown[]> => {
    const rows = await this.find(site.target, {
      where: site.condition as FilterCondition,
      fields: ['id'],
      limit: RELATION_FILTER_ID_CAP + 1,
      ...(execCtx ? { context: execCtx } : {}),
    });
    const matched = Array.isArray(rows) ? rows : [];
    if (matched.length > RELATION_FILTER_ID_CAP) {
      throw relationFilterCapError(site, context, RELATION_FILTER_ID_CAP);
    }
    return matched.map((row) => (row as { id?: unknown } | null)?.id).filter((id) => id !== undefined && id !== null);
  };
  for (const site of sites) {
    if (!site.multiple && SEMI_JOIN_READ_VERBS.has(operation) && this.relationSemiJoinServes(object, site.target, true)) {
      // [relation semi-join] The SAME read as the id read below — same
      // object, condition, projection, limit and context — PLANNED: stopped
      // at its driver call, its final `where` and driver options captured
      // (`relation-semi-join.ts`). `null` when it is not provably that read:
      // the ids are read below instead.
      const leaf = await planRelationSemiJoinLeaf(
        site.target,
        (plan: RelationScopePlan) => this.find(
          site.target,
          {
            where: site.condition as FilterCondition,
            fields: ['id'],
            limit: RELATION_FILTER_ID_CAP + 1,
            ...(execCtx ? { context: execCtx } : {}),
          },
          { [RELATION_SCOPE_PLAN]: plan } as EngineReadOptions,
        ),
        () => readIds(site),
      );
      if (leaf !== null) {
        replacements.push({ kind: 'value', value: { $in: leaf } });
        continue;
      }
    }
    // A multi-valued relation (a JSON list column) has no `IN` membership
    // test on the SQL family, a write verb's `where` reaches no executor
    // boundary, and every case the semi-join is not provably the same read:
    // the condition is matched against the ids the related read returns,
    // under the cap.
    replacements.push(lowerRelationSite(site, await readIds(site)));
  }
  let next = 0;
  return mapRelationConditions(object, operation, schema, where, {
    schemaOf: this.relatedSchemaOf,
    replace: () => replacements[next++],
  });
}

/** What `ObjectQL#planReadScope` takes besides the two object names. */
export interface PlanReadScopeOptions {
  /** The condition on the target, as a read of it takes it (any wire form `find` lowers). Absent: every record the caller reads. */
  where?: FilterCondition;
  /** The caller. Absent: a context-less read, as `find` without one. */
  context?: ExecutionContext;
}

/**
 * The `$in` comparand `ObjectQL#planReadScope` answers: the planned
 * `ReadableIds` leaf over the target (composed at the outer read's executor
 * boundary into one nested subquery), or — on every case the planned read is
 * not provably the id read — the ids of the target the caller reads, under
 * {@link RELATION_FILTER_ID_CAP}.
 */
export type ReadScopeComparand = ReadableIds | unknown[];

/**
 * The `$in` comparand that scopes a column of `object` to the ids of the
 * `target` records the caller reads and `where` matches — the caller-run
 * read of `target`, PLANNED, so the read of `object` that carries the
 * comparand reaches its driver as ONE statement:
 * `col IN (SELECT id FROM target WHERE <target's read scope> AND <where> AND
 * <tenant wall>)`, with no id list read first and no cap.
 *
 * ```ts
 * const scope = await engine.planReadScope('sys_comment', 'account', { where: { status: 'open' }, context });
 * await engine.find('sys_comment', { where: { object_name: 'account', record_id: { $in: scope } }, context });
 * ```
 *
 * It is the read a single-valued nested-relation condition already runs
 * (`relation-semi-join.ts`), offered to in-process callers whose column is
 * not a declared relation — a platform-stamped pointer such as
 * `sys_comment.record_id`. Nothing a request can write changes: this is no
 * filter operator and no wire key, and the leaf it may return is branded
 * (ADR-0139 D1) and known to the engine by identity, so a JSON copy of it in
 * a `where` is refused as a non-list comparand (`INVALID_FILTER` / 400).
 *
 * **As the caller.** `target` is read by this engine's own `find` under
 * `options.context`: its CRUD gate, row scope, the filter-oracle guard on
 * `where`'s fields (a field the caller cannot read is a loud
 * `PERMISSION_DENIED`, never an empty answer), its `beforeFind` hooks, its
 * comparand doors and its token and nested-relation lowering all run. A
 * refusal from that read is the answer.
 *
 * **The outcomes are a relation condition's:**
 *
 * - one subquery where it is provably the id read — the answer is the
 *   planned `ReadableIds` leaf over `target`, composed at the outer read's
 *   executor boundary only when that read's driver options are the planned
 *   read's own;
 * - every other case (`relation-semi-join.ts` names them: a read rule
 *   `target` applies after its driver call, another datasource, a federated
 *   `target`, a different tenancy class under a walled posture, a plan that
 *   did not reach exactly one driver call) — the answer is the ids of
 *   `target` the caller reads, under the engine's cap, and past it the call
 *   is refused (`INVALID_FILTER` / 400), never a cut-off list;
 * - the driver of `object` does not declare
 *   `DriverCapabilities.readableIdsLeaf` (MongoDB, OData) — refused
 *   `INVALID_FILTER` / 400 before anything is planned or read (SQL first:
 *   AGENTS.md Prime Directive 5);
 * - `object` is not registered — `OBJECT_NOT_FOUND`.
 *
 * ## Where the method lives
 *
 * `ObjectQL#planReadScope` is a one-line forwarder in `engine.ts` (a facade
 * file that does not grow, `check:facade-delegation-only`); this function is
 * its body and this docblock its contract. It reads the engine through the
 * delete-and-aggregate facet's host, which already carries every member it
 * needs — the registry, the driver router, the semi-join verdict and the
 * engine itself for `find` — as `getRecordLock` reads it through the update
 * host.
 *
 * Place the answer as the `$in` comparand of a read verb's `where` on
 * `object` (`find`, `findOne`, `count`, `aggregate`), under the same
 * context. A write verb's `where` refuses a leaf, as it always has.
 *
 * ## The body
 *
 * The read is EXACTLY the one {@link lowerRelationConditions} runs for a
 * single-valued relation condition on a read verb — same planned `find`, same
 * projection, limit and context, same fallback id read and the same refusals —
 * entered by the target's name instead of through a relation field. Order, as
 * the relation lowering orders it: the outer object must be registered; its
 * driver must compile the leaf, judged before anything is planned or read;
 * then the planned read, where `relationSemiJoinServes` lets it be one; else,
 * or when the plan does not prove the read, the id read as the caller,
 * refused past the cap.
 */
export async function planReadScope(
  host: Pick<DeleteAndAggregateHost, '_registry' | 'getDriver' | 'relationSemiJoinServes' | 'facade'>,
  object: string,
  target: string,
  options?: PlanReadScopeOptions,
): Promise<ReadScopeComparand> {
  if (!host._registry.getObject(object)) throw objectNotFoundError(object);
  const driver = host.getDriver(object);
  if (!driverCompilesReadableIdsLeaf(driver)) throw readScopeDriverRefusal(object, target, driverNameOf(driver));
  const engine = host.facade;
  const query = {
    ...(options?.where !== undefined ? { where: options.where } : {}),
    fields: ['id'],
    limit: RELATION_FILTER_ID_CAP + 1,
    ...(options?.context ? { context: options.context } : {}),
  };
  // The id read the relation lowering runs: the target read as the caller,
  // `id` only, one id past the cap.
  const readIds = async (): Promise<unknown[]> => {
    const rows = await engine.find(target, { ...query });
    const matched = Array.isArray(rows) ? rows : [];
    if (matched.length > RELATION_FILTER_ID_CAP) throw readScopeCapError(object, target, RELATION_FILTER_ID_CAP);
    return matched.map((row) => (row as { id?: unknown } | null)?.id).filter((id) => id !== undefined && id !== null);
  };
  if (host.relationSemiJoinServes(object, target, true)) {
    const leaf = await planRelationSemiJoinLeaf(
      target,
      (plan: RelationScopePlan) => engine.find(target, { ...query }, { [RELATION_SCOPE_PLAN]: plan } as EngineReadOptions),
      readIds,
    );
    if (leaf !== null) return leaf;
  }
  return readIds();
}

/**
 * [#25672] The fields `context` may query on `object`, asked of the
 * registered `security` service's `getQueryableFields` — the answer the
 * field-read predicate guard is the complement of. `undefined` narrows
 * nothing, and is the answer when no context is carried (a context-less
 * read is never asked about, as `searchAll` does), when no security service
 * is registered or it has no such method, or when it gives no answer: the
 * guard still judges the search, so an absent answer can only leave the
 * request as strict as it was. A throw from the method propagates.
 */
export async function resolveSearchQueryableFields(
  this: Pick<QueryLoweringHost, typeof SECURITY_SERVICE_SOURCE_SLOT>,
  object: string,
  context: ExecutionContext | undefined,
): Promise<ReadonlySet<string> | undefined> {
  if (context === undefined) return undefined;
  // Read from the engine slot at use (see SECURITY_SERVICE_SOURCE_SLOT), never cached.
  const source = (this as unknown as Record<symbol, unknown>)[SECURITY_SERVICE_SOURCE_SLOT];
  if (typeof source !== 'function') return undefined;
  let svc: Partial<Pick<ISecurityService, 'getQueryableFields'>> | undefined;
  try {
    svc = source() ?? undefined;
  } catch {
    // The in-repo kernels throw on a name nothing registered: no service.
    return undefined;
  }
  if (typeof svc?.getQueryableFields !== 'function') return undefined;
  const queryable = await svc.getQueryableFields(object, context as any);
  return queryable === undefined ? undefined : new Set(queryable);
}
