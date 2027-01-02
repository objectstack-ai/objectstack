// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#29986 codemod] The
 * "Summary indexes, related-record expansion, file and reference hydration"
 * section of `ObjectQL`: the bodies of `invalidateSummaryIndex`,
 * `buildSummaryIndex`, `ensureSummaryIndexes`, `getSummaryDescriptors`,
 * `summaryForeignKeyColumns`, `getOwnedSummaryDescriptors`,
 * `initializeSummaryFields`, `recomputeSummaries`, `expandRelatedRecords` moved
 * out of `engine.ts` whole (split by #30012 and #30987).
 *
 * A MOVE, not a redesign. {@link SummariesAndExpansionFacet} is a stateless facet of `ObjectQL`
 * (ruling 6624345766): each static method of it is the body of the `ObjectQL`
 * method of the same name exactly as it stood: not re-indented, not
 * formatted, not edited. The method stays on the class as a one-call stub with
 * its signature, so the published surface, an instance spy and a subclass
 * override are what they were. A public or protected method keeps its
 * docblock on the class, the contract; a private method's docblock moved here
 * with its body. The state stays on `ObjectQL`.
 *
 * The bodies reach the class through {@link SummariesAndExpansionHost}: exactly
 * the `ObjectQL` members they read, private ones included. Every stub hands its
 * body, by a `.call`, the same host: `summariesAndExpansionHost` in
 * `engine-facet-hosts.ts`, built once per engine by the class's static block.
 * Methods go as closures that call them on the engine at call time, so a
 * subclass override or an instance spy is still the one reached; fields and
 * accessors go as GETTERS, read when the body reads them, as they were on the
 * class, and a field a body assigns goes with a SETTER that assigns it on the
 * engine.
 *
 * `ObjectQL` here is `ObjectQLStatics` (imported AS `ObjectQL`): forwarders to the
 * statics the bodies read, private ones included, which the class fills in a
 * static block; the class as a type is `ObjectQLClass`.
 *
 * Values that stayed in `engine.ts` are imported from it (lever (a) of
 * ruling 6591753301); every use is inside a function body, so the import
 * cycle is never read at evaluation time. `index.ts` re-exports nothing from
 * this module.
 */

import { isUniqueDeclared, REFERENCE_VALUE_TYPES, referenceTargetOf, summaryRelationOf } from '@objectstack/spec/data';
import type { QueryAST, ServiceObject } from '@objectstack/spec/data';
import { isStoredMetadataBodyObject } from '@objectstack/spec/kernel';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { withTransientRetry } from '@objectstack/core';
import { summaryKeysMoved } from './summary-batch-accumulation.js';
import { SummaryRecomputeError, type SummaryRecomputeFailure } from './summary-errors.js';
import { aggregateSummaryValue, aggregateSummaryValues, aggregateSummaryValuesTogether, summaryEmptySetValue, summaryRowsKey } from './summary-aggregate.js';
import { ruleReadKey, summaryFieldsReadByRules, type RuleReads } from './summary-rule-reads.js';
import { conversionsPassed, convertedFields, type ConvertingAmount } from './summary-computed-values.js';
import { EXCHANGE_RATE_OBJECT } from './home-amount-projection.js';
import type { SummaryDescriptor } from './summary-aggregate.js';
import { rowsSavedTogether, RowsToldApartError, type WriteBeside } from './insert-rows-together.js';
import { reportRefusedSummaries, summaryReadRefusal, type SummaryReadRefusal } from './summary-read-guard.js';
import { settleTotals, type WrittenTotals } from './summary-recompute-settle.js';
import { heldUnmoved, NEWLY_INSERTED, seemUnmoved, sumsMovedByNewLines, type ComputedParent } from './summary-unmoved-parent.js';
import { holdParentsInOrder } from './summary-parent-lock-order.js';
import { asCallersWrite, inCallersWrite } from './callers-write.js';
import { countReadsCurrentScope, insideHookBody, needsPendingRollUps, pendingRollUps, runAsEngineWork, runAsHookScope, runOutsideHookBody, type RollUpReads } from './summary-batch-current-reads.js';
import { holderIsHooked, hookCouldTell, mayRefuseToCompute, rulesCanRefuse, storesBesideTotals } from './summary-hook-scope.js';
import { ENGINE_WIRE_ONLY_SLOTS, WIRE_ONLY_CANONICAL_SHAPES, hookMatchesObject, hookNamesObject, type HookAccessReads, type HookEntry, type OperationContext } from './engine-top-level.js';
import { isKernelPackageScope } from './engine-actions.js';
import { hooksAndFunctionsHost } from './engine-facet-hosts.js';
import { ObjectQLStatics as ObjectQL } from './engine.js';
import type { ObjectQL as ObjectQLClass } from './engine.js';
import { OwedRollUps } from './summary-batch-owed.js';

/**
 * The engine's own mark on the master `update` a roll-up recompute issues
 * ({@link SummariesAndExpansionFacet.recomputeSummaries}): the write is the
 * SYSTEM's on the master's audit trail. `ObjectQLPlugin`'s
 * `sys_stamp_audit_update` hook reads it off the hook's `input.options` and
 * stamps `updated_by = null` (ADR-0118 D1: a system actor is `null` in a user
 * lookup column, no system account, no sentinel) and a fresh `updated_at`,
 * instead of the triggering child writer's `userId`. Ruling recorded on the
 * card, comment 6902001862: 「确定汇总字段自动重算时主记录的修改人和修改时间怎么记」
 * → 「记为系统并刷新时间」.
 *
 * An OPTION, not a context key, so it reaches exactly the one update it is put
 * on: the master's hooks keep the caller's context — `userId` included, so a
 * record-triggered flow or a hook on the master still knows who triggered the
 * write — and a write one of those hooks issues through `ctx.api` carries the
 * context, never this bag. A symbol, so no options object a door assembles
 * from a request can carry it (`rejectUnknownEngineOptions` reads string keys
 * only, and JSON has no symbols). `Symbol.for`, so every bundle of this
 * package — both entries, ESM and CJS — names the one key, the shape
 * `SECURITY_SERVICE_SOURCE_SLOT` takes for the same reason.
 */
export const SUMMARY_RECOMPUTE_WRITE: unique symbol = Symbol.for('objectstack.objectql.summaryRecomputeWrite');

/**
 * [#33795] One open roll-up deferral scope
 * ({@link SummariesAndExpansionFacet.deferSummaryRecompute}): the recomputes
 * the writes inside it recorded instead of running, and whether it has ended.
 *
 * Ambient (`AsyncLocalStorage`, `ObjectQL.summaryBatchStore`), for the reason
 * the transaction store is: a row's write reaches `recomputeSummaries`
 * through hooks, `ctx.api` writes and the engine's own nested calls, none of
 * which a caller could thread a marker through.
 */
export interface SummaryBatchScope {
  /**
   * The transaction the scope was opened in (the ambient one, or none). Only a
   * write under this same transaction is recorded: the recompute at the end
   * runs here, so a write under any other transaction (one a hook or a nested
   * batch opened and may already have committed) recomputes at once, inside
   * its own transaction, as outside any scope. [ADR-0172 D2] A savepoint of one
   * write is in the transaction around it ({@link SummaryBatchScope.inSavepoint}).
   */
  transaction: unknown;
  /** What the transaction above and each savepoint open in it owe, by their handle (`summary-batch-owed.ts`). */
  owed: Map<unknown, OwedRollUps>;
  /**
   * [ADR-0172 D2] A write opened the savepoint `nested` in `open`. Call one of the
   * two answers when it ends: what it owes joins `open`, or is dropped, and what it
   * had recomputed for writes made before it is owed again.
   */
  inSavepoint: (open: unknown, nested: unknown) => { released: () => Promise<void>; undone: () => void };
  /**
   * [#44239] Opened with `readsCurrent`: what is recorded runs before an
   * operation that could read the pre-batch value (`summary-batch-current-reads.ts`).
   */
  readsCurrent: boolean;
  /** [#46908] Opened by one run of an app's hook (`summary-hook-scope.ts`), inside the scope `outer`, if one is open. */
  hook?: { outer: SummaryBatchScope | undefined };
  /** [#32500] While one insert stores rows its caller would send one by one: their object, whether anything can be pending for them, and whether a read has told the two apart. */
  together?: { object: string; watched: boolean; told: boolean };
  /**
   * [#32500] Run `insert`, which stores rows of `object` together. One by one,
   * what an earlier row left pending would be asked for before each read of a
   * later one. So the same question is asked here as if it were pending: a read
   * the total decides (a permission or a sharing rule that names it) refuses the insert with {@link RowsToldApartError}.
   */
  storingTogether: <T>(object: string, insert: () => Promise<T>) => Promise<T>;
  /** [#44239] Runs one operation's own work inside this scope ({@link SummariesAndExpansionFacet.runInSummaryBatch}). */
  around: (op: OperationContext, executor: () => Promise<any>) => Promise<any>;
  /** [#44239] Runs what is pending when a read's final filter, as the driver is handed it, could tell the difference: `around` saw it before the `beforeFind` hooks and the masters' read scopes. */
  beforeDriverRead: (op: Pick<OperationContext, 'object' | 'operation' | 'ast'>) => Promise<void>;
  /** [#44239] Runs what is pending in a `readsCurrent` scope. */
  settle: () => Promise<void>;
  /** [#44239, #44307] Before a raw `execute`: the engine cannot tell what it reads or writes, so what is pending runs and every proof in {@link SummaryBatchScope.converted} ends. */
  beforeRawCommand: () => Promise<void>;
  /**
   * [#44307] The rows whose amounts a write of this scope has converted, by
   * {@link convertedRowKey}: a roll-up under such an amount is deferred for
   * these rows alone (`summary-computed-values.ts`). A row leaves when it is
   * written, and all of them when a rate or a setting is.
   */
  converted: Map<string, Set<string>>;
  /** [#44307] Counts every time {@link SummaryBatchScope.converted} lost a row, so an insert can tell whether what it converted still stands when it returns. */
  conversionsEnded: number;
  /** [#44307] A write of `object`'s row `id` stored `image`, `filled` by its conversion: keep the amounts it converted. */
  rowConverted: (object: string, id: unknown, image: Record<string, unknown>, filled: Record<string, unknown>, execCtx: ExecutionContext | undefined) => void;
  /**
   * [#44353] What each hook on an object that holds a pending roll-up said its
   * effect on access depends on ({@link HookEntry.accessReads}), asked once per
   * scope. Forgotten when a sharing rule is written, and before a raw command,
   * which may write one.
   */
  accessReads: Map<() => unknown, Promise<HookAccessReads>>;
  /**
   * Set once the outermost callback has settled. Work the callback started
   * and did not await still sees this scope ambiently; a write it makes after
   * this point recomputes at once, as outside any scope, because the one
   * recompute has already run.
   */
  closed: boolean;
}

/**
 * [#33795] Which recorded recomputes of a scope run as one: the same child
 * object under the same caller. The recompute elevates the caller's context
 * (`isSystem`), so what still tells two callers apart is the tenant it is
 * scoped to and the user the parent's hooks are told triggered it. Identity
 * of the context object would not do: the security middleware hands every
 * operation its own copy of the caller's context. The transaction needs no
 * place in the key: a scope records only writes under the transaction it was
 * opened in ({@link SummaryBatchScope.transaction}), so every entry's recorded
 * context carries that one.
 */
function summaryBatchKey(childObject: string, execCtx: ExecutionContext | undefined): string {
  const ctx = execCtx as { tenantId?: unknown; userId?: unknown } | undefined;
  return JSON.stringify([childObject, ctx?.tenantId ?? null, ctx?.userId ?? null]);
}

/**
 * [#33795] The transaction a write runs in, read the way `buildDriverOptions`
 * reads it: the context's own handle unless its unit has closed, else the
 * ambient one (ADR-0034), else none.
 */
function writeTransactionOf(host: Pick<SummariesAndExpansionHost, 'isClosedUnitHandle' | 'txStore'>, execCtx: ExecutionContext | undefined): unknown {
  const explicit = execCtx?.transaction;
  return explicit !== undefined && !host.isClosedUnitHandle(explicit) ? explicit : host.txStore.getStore()?.transaction;
}

/** What `scope` owes as the work running now sees it: in a savepoint of one write its own, else (another transaction too) that of the transaction the scope was opened in. */
function owedNow(host: Pick<SummariesAndExpansionHost, 'isClosedUnitHandle' | 'txStore'>, scope: SummaryBatchScope): OwedRollUps {
  return scope.owed.get(writeTransactionOf(host, undefined)) ?? scope.owed.get(scope.transaction)!;
}

/**
 * [#33795] The summary fields a rule reads, per built summary index: rebuilt
 * when the index is (a registry change), so it is invalidated with metadata
 * changes exactly as the index is (`ensureSummaryIndexes`).
 */
const ruleReadsByIndex = new WeakMap<object, Map<string, RuleReads>>();

/**
 * [#33795, ruling 6928862195 B] Does a rule read any of `descriptors`'
 * summary fields (on another row, or on the summary's own row, through a
 * formula or stored computed field, and up a chain of summaries to the
 * rule)? Then this recompute runs at once inside a batch scope, so a rule's
 * answer during a bulk update is the one-by-one answer
 * (`summary-rule-reads.ts`).
 */
function rollUpReadByARule(host: Pick<SummariesAndExpansionHost, '_registry' | 'summaryIndex'>, descriptors: readonly SummaryDescriptor[]): boolean {
  const { read } = ruleReadsOf(host);
  return descriptors.some((d) => read.has(ruleReadKey(d.parentObject, d.summaryField)));
}

/**
 * [#44313] How many parents one recompute writes at the same time. Each write
 * is several requests to a remote database, and a recompute after a batch
 * waited for them parent by parent. Eight leaves a pool of ten connections, the
 * default, room for other requests.
 */
const PARENTS_AT_ONCE = 8;

/**
 * [#44313] May the parents of one recompute, all of `objects`, be written at
 * the same time and end as they would one after the other? Not when the write of
 * one can reach what the write of another reads or writes:
 *
 * - a roll-up above a parent object: two parents can share one parent of theirs,
 *   and two recomputes of it at once can store the older total;
 * - an app's own logic on the update, a hook from metadata or one registered for
 *   the object by name (a record-triggered flow is one): it can write a row that
 *   several parents share. The platform's hooks on every object (audit, search)
 *   concern the one row written, as they do for two requests at the same time.
 *   A middleware registered for the object by name is such logic too;
 * - a hook that asks for its write's transaction (`requireTransaction`): each
 *   parent would hold a connection of its own, and the locks its hooks take;
 * - a unique value the write stores ({@link storesUniqueTotal}): one parent can
 *   take the value another gives up, and is refused when it arrives first;
 * - a rule that reads a roll-up of `descriptors`, where the references of one of
 *   `objects` lead to one of them, in any number of steps: the rule of one
 *   parent can read the total of another, through a formula of an object between.
 */
function parentsAreIndependent(
  host: Pick<SummariesAndExpansionHost, '_registry' | 'facade' | 'getSummaryDescriptors' | 'summaryIndex'>,
  objects: ReadonlySet<string>,
  descriptors: readonly SummaryDescriptor[],
): boolean {
  const { hooks } = hooksAndFunctionsHost.of(host.facade);
  const updateHooks = ['beforeUpdate', 'afterUpdate'].flatMap((event) => hooks.get(event) ?? []);
  for (const object of objects) {
    if (host.getSummaryDescriptors(object).length > 0 || host.facade.hasObjectMiddleware(object) || storesUniqueTotal(host._registry.getObject(object))) return false;
    if (updateHooks.some((entry) => hookNamesObject(entry, object) || ((entry.meta !== undefined || entry.requireTransaction) && hookMatchesObject(entry, object)))) return false;
  }
  return !rollUpReadByARule(host, descriptors) || !referencesLeadBack(host, objects);
}

/**
 * [#44313] Does a write of a roll-up on `schema` store a value that must be
 * unique: a summary, a stored field computed on the write, or an amount the
 * write converts? Which of them the roll-up moves is not asked: one too many
 * costs only time.
 */
function storesUniqueTotal(schema: ServiceObject | undefined): boolean {
  const fields = (schema?.fields ?? {}) as Record<string, { type?: unknown; unique?: unknown; expression?: unknown } | undefined>;
  const unique = new Set(Object.keys(fields).filter((name) => isUniqueDeclared(fields[name]?.unique)));
  for (const index of (schema?.indexes ?? []) as Array<{ unique?: unknown; fields?: readonly string[] }>) {
    if (isUniqueDeclared(index.unique)) for (const name of index.fields ?? []) unique.add(name);
  }
  if (unique.size === 0) return false;
  const converted = new Set([...convertedFields(fields).values()].flat());
  return [...unique].some((name) => fields[name]?.type === 'summary' || fields[name]?.expression !== undefined || converted.has(name));
}

/** [#44313] Do the references of one of `objects` lead to one of them (itself included), in any number of steps? */
function referencesLeadBack(host: Pick<SummariesAndExpansionHost, '_registry'>, objects: ReadonlySet<string>): boolean {
  const reached = new Set<string>();
  const next = [...objects];
  for (let object = next.pop(); object !== undefined; object = next.pop()) {
    for (const field of Object.values(host._registry.getObject(object)?.fields ?? {})) {
      const target = referenceTargetOf(field as never);
      if (target === undefined || reached.has(target)) continue;
      if (objects.has(target)) return true;
      reached.add(target);
      next.push(target);
    }
  }
  return false;
}

/** [#44307] What every key of one row in {@link SummaryBatchScope.converted} starts with, whoever wrote it. */
const convertedRowPrefix = (object: string, id: unknown): string => `${JSON.stringify([object, String(id)])} `;

/** [#44307] The key of a row in {@link SummaryBatchScope.converted}: the tenant decides whose home currency and rates a row without an organization of its own reads. */
function convertedRowKey(object: string, id: unknown, execCtx: ExecutionContext | undefined): string {
  return convertedRowPrefix(object, id) + JSON.stringify((execCtx as { tenantId?: unknown } | undefined)?.tenantId ?? null);
}

/** [#44307] Is a recorded recompute of `scope` one whose parent converts an amount from the roll-up? It must run at the rate, the code and the date its lines were saved under. */
function pendingConverts(host: Pick<SummariesAndExpansionHost, '_registry' | 'getSummaryDescriptors' | 'isClosedUnitHandle' | 'summaryIndex' | 'txStore'>, scope: SummaryBatchScope): boolean {
  const { conversions } = ruleReadsOf(host);
  return conversions.size > 0 && owedNow(host, scope).pending().some(({ childObject }) =>
    host.getSummaryDescriptors(childObject).some((d) => conversions.has(ruleReadKey(d.parentObject, d.summaryField))));
}

/**
 * [#44307] Must one of the parents in `rows` be recomputed at once, because an
 * amount calculated from the roll-up has not been converted in this scope yet?
 * One by one, the first line that moves the amount is refused when it cannot
 * be converted, so until a write of the parent has passed that, each line asks.
 */
function awaitsConversion(host: Pick<SummariesAndExpansionHost, '_registry' | 'summaryIndex'>, scope: SummaryBatchScope, descriptors: readonly SummaryDescriptor[], rows: readonly any[], execCtx: ExecutionContext | undefined): boolean {
  const { conversions } = ruleReadsOf(host);
  return descriptors.some((d) => {
    const amounts = conversions.get(ruleReadKey(d.parentObject, d.summaryField));
    if (!amounts) return false;
    return rows.some((row) => {
      const id = row?.[d.fkField];
      if (id === undefined || id === null || id === '') return false;
      const converted = scope.converted.get(convertedRowKey(d.parentObject, id, execCtx));
      return !converted || amounts.some((amount) => !converted.has(amount.amountField));
    });
  });
}

/** [#44307] Every amount of `object` a deferred roll-up waits on. */
function convertingAmountsOf(host: Pick<SummariesAndExpansionHost, '_registry' | 'summaryIndex'>, object: string): Set<ConvertingAmount> {
  return new Set([...ruleReadsOf(host).conversions.values()].flat().filter((amount) => amount.object === object));
}

/** [#44307] A write of these moves what a conversion reads beside its row: the rate, the home currency, the time zone. */
const isConversionInput = (object: string): boolean => object === EXCHANGE_RATE_OBJECT || object.startsWith('sys_setting') || object.startsWith('sys_platform_setting');

/** [#44307] End what {@link SummaryBatchScope.converted} holds: one row's, whichever tenant's context proved it ({@link convertedRowPrefix}), or everything. */
function endConversions(scope: SummaryBatchScope, row?: string): void {
  scope.conversionsEnded += 1;
  if (scope.hook?.outer) endConversions(scope.hook.outer, row);
  if (row === undefined) scope.converted.clear();
  else for (const key of scope.converted.keys()) if (key.startsWith(row)) scope.converted.delete(key);
}

/** What a rule reads, cached per built summary index ({@link ruleReadsByIndex}). */
function ruleReadsOf(host: Pick<SummariesAndExpansionHost, '_registry' | 'summaryIndex'>, except?: ReadonlySet<string>): RuleReads {
  const index = host.summaryIndex;
  const known = (index && ruleReadsByIndex.get(index)) ?? new Map<string, RuleReads>();
  const key = [...except ?? []].sort().join(' ');
  let reads = known.get(key);
  if (!reads) {
    reads = summaryFieldsReadByRules(host._registry.getAllObjects(), index ? [...index.values()].flat() : [], except);
    if (index) ruleReadsByIndex.set(index, known.set(key, reads));
  }
  return reads;
}

/**
 * The `ObjectQL` members the bodies of {@link SummariesAndExpansionFacet} read — every one of
 * them, and no other. Each is typed AS the class member (an indexed access on
 * the class), so a change to a member's signature on the class is a change
 * here too. `readonly` members are the getters; the others are fields a body
 * assigns.
 */
export interface SummariesAndExpansionHost {
  readonly _registry: ObjectQLClass['_registry'];
  buildSummaryIndex: ObjectQLClass['buildSummaryIndex'];
  ensureSummaryIndexes: ObjectQLClass['ensureSummaryIndexes'];
  expandRelatedRecords: ObjectQLClass['expandRelatedRecords'];
  /** The engine itself: a moved body reads `this.facade` where the method read a bare `this` (#30020). */
  readonly facade: ObjectQLClass;
  find: ObjectQLClass['find'];
  getOwnedSummaryDescriptors: ObjectQLClass['getOwnedSummaryDescriptors'];
  getSummaryDescriptors: ObjectQLClass['getSummaryDescriptors'];
  invalidateSummaryIndex: ObjectQLClass['invalidateSummaryIndex'];
  isClosedUnitHandle: ObjectQLClass['isClosedUnitHandle'];
  readonly logger: ObjectQLClass['logger'];
  serveReferenceNames: ObjectQLClass['serveReferenceNames'];
  readonly summaryBatchStore: ObjectQLClass['summaryBatchStore'];
  summaryIndex: ObjectQLClass['summaryIndex'];
  summaryIndexByParent: ObjectQLClass['summaryIndexByParent'];
  summaryIndexRevision: ObjectQLClass['summaryIndexRevision'];
  readonly summaryRetryOptions: ObjectQLClass['summaryRetryOptions'];
  readonly txStore: ObjectQLClass['txStore'];
  update: ObjectQLClass['update'];
}

/**
 * Run every recompute `owes` has pending, take each off it, and add what failed
 * to its failures. One that throws, where a parent that cannot be written is a
 * failure, stays recorded for the next run and is thrown once the others have
 * run.
 */
async function runRecorded(
  host: Pick<SummariesAndExpansionHost, '_registry' | 'facade' | 'getSummaryDescriptors' | 'isClosedUnitHandle' | 'logger' | 'summaryBatchStore' | 'summaryIndex' | 'summaryRetryOptions' | 'txStore' | 'update'>,
  owes: OwedRollUps,
): Promise<void> {
  let thrown: { error: unknown } | undefined;
  for (const { owed, pieces } of owes.begin()) {
    try {
      owes.failures.push(...await SummariesAndExpansionFacet.recomputeSummaries.call(host, owed.childObject, owed.records, owed.previous, owed.execCtx));
      owes.settled(pieces);
    } catch (error) {
      thrown ??= { error };
    }
  }
  if (thrown) throw thrown.error;
}

/** [#44239] In a `readsCurrent` scope, could `op` tell what is pending from what is stored ({@link needsPendingRollUps})? */
function readsPending(host: Pick<SummariesAndExpansionHost, '_registry' | 'facade' | 'getSummaryDescriptors' | 'isClosedUnitHandle' | 'logger' | 'summaryBatchStore' | 'summaryIndex' | 'txStore'>, scope: SummaryBatchScope, op: Pick<OperationContext, 'object' | 'operation' | 'ast'>): boolean | Promise<boolean> {
  if (!scope.readsCurrent) return false;
  const children = owedNow(host, scope).pending().map((owed) => owed.childObject);
  const reads = rollUpReadsOf(host, scope);
  if (scope.hook && hookCouldTell(host, op, children, reads)) return true;
  return needsPendingRollUps(op, children, reads);
}

/**
 * [#46908] Could something on an object above `childObject` tell one update of it
 * from one for each line? A hook on its update, a middleware of its own, a rule
 * that can refuse it, a value stored beside the totals, or a unique value a total
 * can take from another parent between two lines.
 */
function seesEachRecompute(host: Pick<SummariesAndExpansionHost, '_registry' | 'facade' | 'getSummaryDescriptors' | 'logger' | 'summaryBatchStore'>, scope: SummaryBatchScope, childObject: string): boolean {
  const reads = rollUpReadsOf(host, scope);
  const above = [...pendingRollUps([childObject], reads).keys()];
  return holderIsHooked(above, reads) || mayRefuseToCompute(host, [childObject, ...above].flatMap((object) => reads.descriptorsOf(object))) || above.some((object) => {
    const schema = host._registry.getObject(object);
    return host.facade.hasObjectMiddleware(object) || rulesCanRefuse(schema) || storesBesideTotals(reads.fieldsOf(object)) || storesUniqueTotal(schema);
  });
}

/** What {@link needsPendingRollUps} reads, from this engine and `scope`. */
function rollUpReadsOf(host: Pick<SummariesAndExpansionHost, '_registry' | 'facade' | 'getSummaryDescriptors' | 'logger' | 'summaryBatchStore'>, scope: SummaryBatchScope): RollUpReads {
  return {
    descriptorsOf: (object) => host.getSummaryDescriptors(object),
    fieldsOf: (object) => host._registry.getObject(object)?.fields as ReturnType<RollUpReads['fieldsOf']>,
    hooksOn: (event) => host.facade['hooks'].get(event) ?? [],
    accessReadsOf: (entry) => accessReadsOf(host, scope, entry),
  };
}

/** [#32500] The objects whose rows a read has told apart, by the roll-up index it happened under: forgotten when the metadata changes. */
const toldApart = new WeakMap<object, Set<string>>();

/** [#32500] Refuse the insert that stores rows together when `op`, work it causes, could tell ({@link SummaryBatchScope.storingTogether}). Only a read the total decides: the platform's permission gate reads the whole parent for each row, and judges by filters; what an app's hook may look at is judged before (`insert-rows-together.ts`). */
async function refuseToldApart(host: Parameters<typeof rollUpReadsOf>[0], scope: SummaryBatchScope, op: Pick<OperationContext, 'object' | 'operation' | 'ast'>): Promise<void> {
  const { together } = scope;
  if (!together?.watched || (op.operation === 'insert' && op.object === together.object)) return;
  together.told ||= await needsPendingRollUps(op, [together.object], rollUpReadsOf(host, scope), true);
  if (together.told) throw new RowsToldApartError(together.object);
}

/** The table the sharing rules are stored in: a write of it may change what the rules' hook decides by. */
const SHARING_RULES = 'sys_sharing_rule';

/**
 * [#44353] {@link HookEntry.accessReads}, asked once per scope: outside it, so
 * the reads the hook makes to answer run nothing that is pending, and in its
 * transaction, so they see what the batch wrote. A hook that fails to answer,
 * or answers no list, counts as deciding by anything. So does every hook of a scope outside a
 * transaction: one that says it waits for the commit has none to wait for.
 */
async function accessReadsOf(host: Pick<SummariesAndExpansionHost, 'logger' | 'summaryBatchStore'>, scope: SummaryBatchScope, entry: HookEntry): Promise<HookAccessReads> {
  const ask = entry.accessReads;
  if (!ask || scope.transaction === undefined) return undefined;
  let answer = scope.accessReads.get(ask);
  if (!answer) {
    answer = host.summaryBatchStore.run(undefined as never, async () => await ask()).then((said) => (Array.isArray(said) ? said : undefined)).catch((error) => {
      host.logger.warn('A hook could not say what its effect on record access depends on, so the batch recomputes per line', { packageId: entry.packageId, error: (error as any)?.message });
      return undefined;
    });
    scope.accessReads.set(ask, answer);
  }
  return await answer;
}

/** Run `work` outside the open scope. [#44307] What it writes, and what a hook on that writes, passes no seam of the scope, so no conversion stands after it. */
async function outsideScope<T>(host: Pick<SummariesAndExpansionHost, 'summaryBatchStore'>, scope: SummaryBatchScope, work: () => Promise<T>): Promise<T> {
  try { return await host.summaryBatchStore.run(undefined as never, work); } finally { endConversions(scope); }
}

/** [#44239] Run what `scope` recorded before its end, outside it, while `needed()` says so; asked again after each wait, since a write beside this one may have recorded more. */
async function settleEarly(host: ThisParameterType<typeof SummariesAndExpansionFacet.deferSummaryRecompute>, scope: SummaryBatchScope, needed: () => boolean | Promise<boolean>): Promise<void> {
  const owes = owedNow(host, scope);
  while (!scope.closed && (owes.settling || (owes.pending().length > 0 && await needed()))) {
    owes.settling ??= outsideScope(host, scope, () => runRecorded(host, owes)).finally(() => { owes.settling = undefined; });
    await owes.settling;
  }
}

/** The bodies of the "Summary indexes, related-record expansion, file and reference hydration" section of `ObjectQL`: a stateless facet, called by the class's stubs. */
export class SummariesAndExpansionFacet {
  /** Invalidate the cached roll-up summary index (call when metadata changes). */
  static invalidateSummaryIndex(this: Pick<SummariesAndExpansionHost, 'summaryIndex' | 'summaryIndexByParent'>): void {
    this.summaryIndex = null;
    this.summaryIndexByParent = null;
  }

  /** Scan all registered objects for `summary` fields and index them BOTH ways
   *  — by the child object they aggregate and by the parent object that owns
   *  them — resolving the child→parent FK field. One scan, two views of the
   *  identical descriptor objects, so the two indexes can never disagree about
   *  which roll-ups exist.
   *
   *  [#9154] The registry read PROPAGATES. It used to be
   *  `try { (registry as any).getAllObjects?.() ?? [] } catch { [] }`, which
   *  answered a read that could not run with an invented *"no object declares a
   *  roll-up"* — the same shape #8895 ruled on (*discriminate or propagate*)
   *  and #9002 removed from the two delete-cascade seams, and there is no
   *  benign failure class to discriminate here either: an unreadable registry
   *  is never truthfully "no roll-ups". An empty index means
   *  {@link recomputeSummaries} recomputes nothing after every insert / update
   *  / delete, so every parent summary field keeps a stale value while every
   *  write reports success and nothing is logged.
   *
   *  Both halves of the swallow are gone, not just the `catch`: the optional
   *  call `?.()` absorbed a registry that does not implement `getAllObjects` at
   *  all — the same structural omission a test double really did ship, and one
   *  that is invisible precisely because it never throws. A plain call fails
   *  loudly on it.
   *
   *  ⚠️ This is a STRUCTURAL close, not a live defect: `SchemaRegistry`'s
   *  `getAllObjects()` is a walk over in-memory `Map`s calling `resolveObject()`
   *  — which returns `undefined` on every failure branch it models — over a
   *  fold that is spreads and comparisons. No I/O, no driver, no `throw` on the
   *  measured path. The pin lives in
   *  `engine-summary-index-registry-read-failure.test.ts`.
   *
   *  [#19082] The SECOND way this one function invented *"nothing to
   *  recompute"* — a different input, the same outcome. The child→parent FK
   *  was resolved by comparing the child field's `reference` carrier to the
   *  parent's name, so a carrier no reader can read (a non-string where
   *  `FieldSchema.reference` declares an optional string) compared false
   *  against every name, `fkField` stayed unset, and the `continue` below
   *  dropped a DECLARED roll-up out of both indexes with nothing logged.
   *
   *  ⛔ The fix is NOT a looser comparison — that would trade a silent
   *  stall for a MIS-MATCHED foreign key, which is more expensive. The
   *  carrier is read through the one arbiter and the skip now SAYS SO, at
   *  `error` (a persisted summary silently stops tracking its children while
   *  every write keeps reporting success — the durability class). Absence and
   *  every readable carrier behave exactly as before; the resolution rule
   *  itself is deliberately left where PR #18503's C2 boundary put it. Pinned
   *  in `engine-summary-index-unreadable-carrier.test.ts`, both directions. */
  static buildSummaryIndex(this: Pick<SummariesAndExpansionHost, '_registry' | 'logger'>): {
    byChild: Map<string, SummaryDescriptor[]>;
    byParent: Map<string, SummaryDescriptor[]>;
  } {
    const index = new Map<string, SummaryDescriptor[]>();
    const byParent = new Map<string, SummaryDescriptor[]>();
    const refused = new Map<string, SummaryReadRefusal>();
    const objects: ServiceObject[] = this._registry.getAllObjects();
    for (const parent of objects as any[]) {
      const fields = parent?.fields;
      if (!fields || typeof fields !== 'object' || Array.isArray(fields)) continue;
      for (const [summaryField, def] of Object.entries(fields)) {
        const d: any = def;
        if (d?.type !== 'summary' || !d.summaryOperations) continue;
        const so = d.summaryOperations;
        const childObject = so.object;
        const fn = so.function;
        if (!childObject || !fn) continue;
        // Resolve the FK on the child pointing back to this parent.
        let fkField: string | undefined = so.relationshipField;
        // [#19082] Candidate relation fields on the child whose `reference`
        // carrier no reader can read, spelled `<child>.<field>`. Collected
        // rather than thrown on — see the two comments below.
        const unreadableCarriers: string[] = [];
        if (!fkField) {
          // [#44748] An authored link wins over the platform's own columns
          // ({@link summaryRelationOf}).
          //
          // [#19082] The carrier is read through the ONE arbiter, the same
          // one {@link ObjectQL.planCascadeAtomicity} and
          // {@link ObjectQL.cascadeDeleteRelations} were routed through —
          // but its refusal is CAUGHT here instead of propagated, for a
          // reason those two seams do not have: this is a SCAN over every
          // relation field on the child, looking for the one that points
          // back. Letting the first unreadable carrier throw would hide a
          // perfectly readable sibling that IS the foreign key, turning a
          // roll-up that works today into a hard failure of every write.
          // Unreadability is recorded, and it is what the skip below stops
          // being silent about; a field that names no target is a legal thing
          // to declare and stays silent.
          fkField = summaryRelationOf(this._registry.getObject(childObject), parent.name,
            (field) => unreadableCarriers.push(`${childObject}.${field}`))?.field;
        }
        if (!fkField) {
          // [#19082] The skip is unchanged; its SILENCE is what ends here.
          //
          // An unreadable carrier compares false against every name, so
          // `fkField` stayed unset and this `continue` dropped a DECLARED
          // roll-up out of both indexes with no diagnostic anywhere — the
          // second way this one function invents "nothing to recompute" (the
          // first, the registry read, is #9154 above). It is a durability
          // degradation by the repo's own test: every write keeps reporting
          // success while a persisted summary value silently stops tracking
          // its children, so it is an `error`, not a `warn`, and it owes both
          // the consequence and the fix in the line it prints.
          //
          // Said once per INDEX BUILD, never once per write:
          // {@link ensureSummaryIndexes} memoises the result against the
          // registry's `objectRevision`, which moves only on a metadata
          // mutation. And only the unreadable case speaks — a roll-up whose
          // child genuinely declares no relation field at all is a different
          // (and much louder at authoring time) condition, left exactly as it
          // was rather than widened into here.
          if (unreadableCarriers.length > 0) {
            const msg =
              `[summary-index] ${parent.name}.${summaryField} is NOT indexed and will NOT recompute: `
              + `its roll-up over '${childObject}' has no resolvable foreign key, because `
              + `${unreadableCarriers.length} candidate relation field(s) on '${childObject}' carry a `
              + `\`reference\` no reader can read (${unreadableCarriers.join(', ')}). `
              + `\`FieldSchema.reference\` is an optional STRING — the target object's name — and a `
              + `non-string carrier is refused by \`ObjectSchema.safeParse\`, so such a definition `
              + `reached this registry around the parse seam (a raw \`registerObject\`, or a metadata `
              + `row stored before that tightening). CONSEQUENCE: ${parent.name}.${summaryField} keeps `
              + `whatever value it holds now through EVERY insert / update / delete of '${childObject}', `
              + `while every one of those writes reports success and nothing else reports this. FIX: `
              + `spell the carrier as the target object name (reference: '${parent.name}') on the `
              + `child's master_detail/lookup field, or name the foreign key explicitly with `
              + `summaryOperations.relationshipField on ${parent.name}.${summaryField}.`;
            // Sanctioned logger shape (PR #9750): reach for `error`, fall back
            // to `warn` — ⛔ never an optional call like `logger.error?.()`,
            // which emits nothing against a sink that has no `error`.
            if (typeof this.logger.error === 'function') this.logger.error(msg);
            else this.logger.warn(msg);
          }
          continue; // can't resolve the relationship — skip
        }
        // Optional per-summary predicate: only child rows matching it are
        // aggregated (e.g. sum receipts where { status: 'received' }). ANDed with
        // the parent-FK match at recompute time. Ignore a non-object filter.
        const filter = so.filter && typeof so.filter === 'object' && !Array.isArray(so.filter)
          ? so.filter as Record<string, unknown>
          : undefined;
        const descriptor: SummaryDescriptor = {
          parentObject: parent.name, summaryField, childObject, fkField, fn, sourceField: so.field, filter,
        };
        // A roll-up names no column the platform never returns: such a one is
        // left out of both indexes, so nothing computes it and no child write
        // fails over it, and the log names it once (`summary-read-guard.ts`).
        // Asked about the descriptor, so what is judged is what is computed.
        const refusal = summaryReadRefusal(parent.name, summaryField, {
          object: childObject, function: fn, field: descriptor.sourceField, filter, relationshipField: fkField,
        }, (name) => this._registry.getObject(name));
        if (refusal) {
          refused.set(`${parent.name}.${summaryField}`, refusal);
          continue;
        }
        const list = index.get(childObject) ?? [];
        list.push(descriptor);
        index.set(childObject, list);
        // Same descriptor, parent-side view. Only descriptors that made it this
        // far are indexed either way, so "seeded at insert" and "maintained by
        // recompute" are the same set by construction — a roll-up whose
        // relationship could not be resolved (the `continue` above) is left
        // untouched on both paths rather than seeded with a 0 nothing updates.
        const owned = byParent.get(parent.name) ?? [];
        owned.push(descriptor);
        byParent.set(parent.name, owned);
      }
    }
    reportRefusedSummaries(this._registry, refused, this.logger);
    return { byChild: index, byParent };
  }

  /**
   * Ensure both roll-up indexes are present and current. Split out of
   * {@link getSummaryDescriptors} so the parent-side view (#5749) shares the
   * exact same staleness rule instead of re-deriving one.
   *
   * ## [#9154] A failed build leaves NO cache entry — *a poisoned cache entry
   * must not survive the read that poisoned it*
   *
   * This is the limb that made the swallow removed from
   * {@link buildSummaryIndex} worse than its two #9002 siblings. Those invented
   * an answer ONCE, per delete. Here the answer is MEMOIZED and stamped with the
   * registry's current `objectRevision` — so one failed read did not degrade one
   * write, it installed an empty index that every subsequent write then read as
   * a measured answer. And `objectRevision` moves only on a metadata MUTATION
   * (`registerObject`, `unregisterObject`, `unregisterObjectsByPackage`,
   * `removeObjectOverlay`, `invalidate`, `invalidateAll`, `reset`) — never on a
   * data write. A steady-state deployment performs none of those, so the
   * invented emptiness outlived its cause for the whole process lifetime,
   * ending only at a restart or at an unrelated publish. The failure was not
   * "briefly wrong"; it was wrong until an unrelated event.
   *
   * Two things hold the invariant, and both are load-bearing — do not reorder:
   *
   *  1. the build runs to completion into a LOCAL before anything is published
   *     to `this`, so a throw cannot leave a half-written pair of indexes, and
   *     the revision stamp is written LAST — an unstamped failure is retried on
   *     the very next call rather than being remembered as an answer;
   *  2. the `catch` below clears whatever was cached and resets the stamp before
   *     rethrowing. Behaviourally that is a no-op today (nothing reads the
   *     fields without coming through here first, and the stale entry would be
   *     rebuilt anyway) — it is here so the guarantee is stated in code instead
   *     of resting on the survey in (1). ⛔ It swallows nothing: the error is
   *     rethrown unchanged, and `engine-summary-index-registry-read-failure.test.ts`
   *     pins both the propagation and the retry.
   */
  static ensureSummaryIndexes(this: Pick<SummariesAndExpansionHost, '_registry' | 'buildSummaryIndex' | 'invalidateSummaryIndex' | 'summaryIndex' | 'summaryIndexByParent' | 'summaryIndexRevision'>): void {
    // Rebuild whenever the REGISTRY's object set has moved since the index was
    // built — not only when someone remembered to call
    // `invalidateSummaryIndex`. That single site (`registerApp`) is bypassed by
    // the runtime publish path, which registers straight into the registry
    // (`protocol.saveMetaItem` → `registry.registerObject`). A kernel that had
    // already done one write — publishing itself writes `sys_metadata` — held an
    // index built before the new object existed, so every child write of a
    // freshly published roll-up skipped the recompute and the parent read null
    // until the process restarted. That is exactly how an AI-built app's
    // "已完成任务数" shipped empty over correct metadata (cloud#970).
    const revision = (this._registry as unknown as { objectRevision?: number })?.objectRevision;
    const stale = typeof revision === 'number' && revision !== this.summaryIndexRevision;
    if (!this.summaryIndex || !this.summaryIndexByParent || stale) {
      let built: { byChild: Map<string, SummaryDescriptor[]>; byParent: Map<string, SummaryDescriptor[]> };
      try {
        built = this.buildSummaryIndex();
      } catch (err) {
        // [#9154] Nothing measured came back, so nothing is remembered — not
        // even the entry that was already here, which the staleness test above
        // has just judged out of date. The next call rebuilds from scratch.
        this.invalidateSummaryIndex();
        this.summaryIndexRevision = -1;
        throw err;
      }
      this.summaryIndex = built.byChild;
      this.summaryIndexByParent = built.byParent;
      if (typeof revision === 'number') this.summaryIndexRevision = revision;
    }
  }

  /** Roll-up descriptors for summaries that aggregate `childObject` — i.e. the
   *  ones a write to `childObject` must recompute. Semantics unchanged. */
  static getSummaryDescriptors(this: Pick<SummariesAndExpansionHost, 'ensureSummaryIndexes' | 'summaryIndex'>, childObject: string): SummaryDescriptor[] {
    this.ensureSummaryIndexes();
    return this.summaryIndex!.get(childObject) ?? [];
  }

  /** [#26950] The child-side foreign-key columns the roll-ups over
   *  `childObject` read: what a predicate write must read off its matched rows,
   *  before it writes, to hand {@link recomputeSummaries} the parents to
   *  recompute. Empty when no roll-up aggregates `childObject`. */
  static summaryForeignKeyColumns(this: Pick<SummariesAndExpansionHost, 'getSummaryDescriptors'>, childObject: string): string[] {
    return [...new Set(this.getSummaryDescriptors(childObject).map((desc) => desc.fkField))];
  }

  /** [#34465] The roll-ups over `childObject` whose summary field a rule reads
   *  — the same judgement that keeps a recompute from being deferred
   *  (`summary-rule-reads.ts`, ruling 6928862195 B). A predicate update folds
   *  exactly these into the values its rules read, so each matched row is
   *  judged as one-by-one updates judge it. Empty when no rule reads any. */
  static summaryDescriptorsReadByRules(this: Pick<SummariesAndExpansionHost, '_registry' | 'getSummaryDescriptors' | 'summaryIndex'>, childObject: string): SummaryDescriptor[] {
    const descriptors = this.getSummaryDescriptors(childObject);
    if (descriptors.length === 0) return [];
    const { read } = ruleReadsOf(this);
    return descriptors.filter((d) => read.has(ruleReadKey(d.parentObject, d.summaryField)));
  }

  /** The body of `ObjectQL#rowsSavedTogether`: `insert-rows-together.ts`, over this engine's hooks, objects and roll-ups. */
  static rowsSavedTogether(this: Pick<SummariesAndExpansionHost, '_registry' | 'facade' | 'getSummaryDescriptors' | 'summaryIndex' | 'txStore'>, name: string, beside: readonly WriteBeside[] = []): readonly string[] | undefined {
    // An unknown object is refused by its write, not here. Inside an open unit
    // the caller could not take a refused save back before it runs again.
    if (this.txStore.getStore() || !this._registry.getObject(name)) return undefined;
    const object = this.facade['resolveObjectName'](name);
    this.getSummaryDescriptors(object); // builds the index `toldApart` is kept by
    if (this.summaryIndex && toldApart.get(this.summaryIndex)?.has(object)) return undefined;
    const { hooks } = hooksAndFunctionsHost.of(this.facade);
    return rowsSavedTogether(object, beside.map((write) => ({ ...write, object: this.facade['resolveObjectName'](write.object) })), {
      descriptorsOf: (child) => this.getSummaryDescriptors(child),
      fieldsOf: (name) => this._registry.getObject(name)?.fields as never,
      hooksOn: (event) => hooks.get(event) ?? [],
      readByRules: (except) => ruleReadsOf(this, except).read,
      hasOwnMiddleware: (name) => this.facade.hasObjectMiddleware(name),
      isPlatformObject: (name) => {
        if (name.startsWith('sys_')) return true;
        const owner = this._registry.getObjectOwner(name)?.packageId;
        return owner !== undefined && isKernelPackageScope(this._registry.getPackage(owner)?.manifest);
      },
    });
  }

  /** The body of `ObjectQL#getOwnedSummaryDescriptors`; the method's docblock there is its contract. */
  static getOwnedSummaryDescriptors(this: Pick<SummariesAndExpansionHost, 'ensureSummaryIndexes' | 'summaryIndexByParent'>, parentObject: string): SummaryDescriptor[] {
    this.ensureSummaryIndexes();
    return this.summaryIndexByParent!.get(parentObject) ?? [];
  }

  /**
   * Seed the roll-up `summary` fields a freshly-created row owns (#5749).
   *
   * `recomputeSummaries` only ever visits parents named by a child write, so a
   * parent that has NEVER had a child is never visited and its summary column
   * keeps whatever insert put there — `null`. Delete the last child and the
   * parent DOES get visited (via `previous`) and lands on 0. Same logical state,
   * two different values: `filter ["task_count","=",0]` silently skipped every
   * parent that never had a child, and so did sorting, GROUP BY and any formula
   * reading the field (null propagation).
   *
   * The fix is at the producer: write the empty-collection value at create time,
   * so `count`/`sum` start at 0 and only ever move to another number.
   * `min`/`max`/`avg` have no empty-set value and deliberately stay `null` —
   * {@link summaryEmptySetValue} is the single list both this and the recompute
   * fallback read.
   *
   * Author-supplied values are never overwritten. The `!= null` test matches
   * {@link applyFieldDefaults} exactly (#2706): on INSERT an explicit `null` is
   * "no value supplied", any real value — including a deliberate 0 or a seeded
   * count — is respected. Runs before the `beforeInsert` hooks for the same
   * reason defaults do, so a hook still has the final say.
   *
   * Existing rows are untouched: this is create-time only, so parents already
   * stored with `null` stay `null` until a child write recomputes them.
   */
  static initializeSummaryFields(this: Pick<SummariesAndExpansionHost, 'getOwnedSummaryDescriptors'>, object: string, record: any): any {
    const descriptors = this.getOwnedSummaryDescriptors(object);
    if (descriptors.length === 0) return record;
    if (!record || typeof record !== 'object' || Array.isArray(record)) return record;
    let out: Record<string, unknown> = record;
    for (const desc of descriptors) {
      const seed = summaryEmptySetValue(desc.fn);
      if (seed == null) continue; // min/max/avg — undefined on an empty set
      if (out[desc.summaryField] != null) continue; // author supplied a value
      if (out === record) out = { ...record };
      out[desc.summaryField] = seed;
    }
    return out;
  }

  /**
   * Recompute roll-up `summary` fields on parent records after a child write.
   * For each affected parent (the FK value on the changed/old child record), it
   * aggregates the child collection and writes the result onto the parent's
   * summary field. Runs in the caller's execution context — SYSTEM-ELEVATED,
   * see below — so it joins the same transaction (e.g. the cross-object batch)
   * when one is open.
   *
   * # Why the recompute is system-elevated (#7673)
   *
   * A roll-up is ENGINE-DERIVED state on the parent, not a caller write to it.
   * The permission decision that matters — may this caller write the CHILD —
   * has already been made by the time we get here; whether
   * `showcase_project.task_count` may be refreshed is not a question about the
   * caller's grant on `showcase_project`.
   *
   * Passing the caller's own context straight through made it one, and the
   * ordinary parent/child shape — a child more widely writable than its parent
   * (tasks, line items, comments, time entries) — broke on it in three
   * separate ways, all of them fail-open:
   *
   *   1. **A granted child write returned 500 after the row was written.** The
   *      parent update raised `PermissionDeniedError`, which this method
   *      recorded as a failure and the three call sites then threw as
   *      `SummaryRecomputeError` — mapped to a 500 by REST, on a write that had
   *      already COMMITTED. A client that retried created a duplicate row
   *      (#7673 / #7719, measured on `examples/app-showcase`: a plain member
   *      holding `showcase_task: create + read` 500'd on every POST and PATCH).
   *   2. **The aggregate was computed from the caller's VISIBLE subset.** Where
   *      the caller COULD write the parent, the recompute succeeded and stored
   *      an RLS-scoped count — a parent column silently rewritten to one
   *      reader's view of the child collection. A roll-up is a property of the
   *      parent, never of whoever happened to touch a child.
   *   3. **An author-declared `readonly: true` roll-up column was stripped.**
   *      The write-path read-only strip runs on `!context.isSystem`, and the
   *      recompute's payload is "caller supplied" from its point of view, so
   *      the summary silently never landed.
   *
   * Elevation is a `sudo()`-shaped derivative of the caller's context
   * (`{ ...execCtx, isSystem: true }`), NOT a bare `{ isSystem: true }`: the
   * open transaction handle, `tenantId` and `timezone` must survive, or the
   * recompute leaves the caller's transaction and stops being tenant-scoped.
   * That makes this the same posture the roll-up's two OTHER writers already
   * hold — `initializeSummaryFields` runs inside the engine's own insert, and
   * `backfillSummaryNulls` (#6063) elevates explicitly — so all three writers
   * of a summary column now agree about who owns it.
   *
   * What this does NOT do: it never widens what the caller may read or write.
   * The parent's own row stays governed by the caller's grants (a direct
   * `update` of the parent is refused exactly as before), the summary field
   * stays subject to the parent's FLS on read, and the only value this path can
   * move is the one the author DECLARED as a function of the child collection.
   *
   * # Who the master's audit trail names
   *
   * The SYSTEM, not the child's writer: the parent update carries
   * {@link SUMMARY_RECOMPUTE_WRITE}, so the audit stamp writes
   * `updated_by = null` and refreshes `updated_at` (a figure on the master did
   * change). Elevation alone would not say this — `userId` rides the elevated
   * context on purpose, and the stamp reads it — which is how a finance user
   * who only inserted an invoice came to read as the contract's last editor.
   * Insert, update, delete and a re-parent of a child all reach the master
   * through this one write, so they all stamp the same way.
   *
   * # Two saves that overlap (#46117)
   *
   * The total is read, and then written. Another save of a line can land
   * between the two, so each total is read once more after the write, and
   * written again if it moved (`summary-recompute-settle.ts`).
   *
   * # A total that has not moved (#46412)
   *
   * A parent that stores every total already is not written, so nothing of it
   * runs (`summary-unmoved-parent.ts`). It is read again after that as after a
   * write. The roll-ups above it are checked all the same, and written only
   * where they are wrong: a request sent again after `ERR_SUMMARY_RECOMPUTE`
   * repairs whichever record of the chain the first one left stale. `above` is
   * that check, and holds the totals it has seen, so records that lead back to
   * themselves end.
   */
  static async recomputeSummaries(this: Pick<SummariesAndExpansionHost, '_registry' | 'facade' | 'getSummaryDescriptors' | 'isClosedUnitHandle' | 'logger' | 'summaryBatchStore' | 'summaryIndex' | 'summaryRetryOptions' | 'txStore' | 'update'>, childObject: string, records: any, previous: any, execCtx?: ExecutionContext, above?: Set<string>): Promise<SummaryRecomputeFailure[]> {
    const descriptors = this.getSummaryDescriptors(childObject);
    if (descriptors.length === 0) return [];

    // [#33795] Inside an open deferral scope the recompute is RECORDED, not
    // run: the scope runs it once, over every row recorded, when its callback
    // settles (`deferSummaryRecompute`). Nothing else of the write moves —
    // its hooks, validation, audit and realtime ran where they run. No
    // failure can be reported here, so none is: the scope reports them.
    // Only a write under the scope's own transaction, or in a savepoint a
    // write has in it, is recorded; one under
    // another (a hook's `ctx.api.transaction`, a nested atomic batch) may
    // commit before the scope ends, so it recomputes now, inside it. A
    // roll-up a rule reads is not recorded either (ruling 6928862195 B): it
    // recomputes after each row, so the next row's rule, and the parent's
    // own rule judging the recompute's write, read it as one-by-one updates
    // would. Nor is one under an amount that is yet to be converted (#44307).
    const scope = this.summaryBatchStore.getStore();
    const owes = scope?.owed.get(writeTransactionOf(this, execCtx));
    if (scope && !scope.closed && owes?.records && !rollUpReadByARule(this, descriptors)
      && !awaitsConversion(this, scope, descriptors, [records, previous].flat(), execCtx)) {
      // [#44239] A child a hook wrote recomputes at once, after what is
      // pending: the rest of the operation the hook belongs to reads the total.
      // [#46908] So does one below a record that could tell, with all above it.
      if (scope.readsCurrent && (insideHookBody() || (scope.hook && seesEachRecompute(this, scope, childObject)))) {
        await scope.settle();
        return await outsideScope(this, scope, () => SummariesAndExpansionFacet.recomputeSummaries.call(this, childObject, records, previous, execCtx));
      }
      const fkFields = [...new Set(descriptors.map((d) => d.fkField))];
      const keysOf = (r: unknown): Record<string, unknown> => {
        const keys: Record<string, unknown> = {};
        if (r && typeof r === 'object') for (const f of fkFields) keys[f] = (r as Record<string, unknown>)[f];
        return keys;
      };
      const keysOfAll = (rows: unknown) => (Array.isArray(rows) ? rows : rows ? [rows] : []).map(keysOf);
      owes.owe(summaryBatchKey(childObject, execCtx), { childObject, execCtx, records: keysOfAll(records), previous: keysOfAll(previous) });
      return [];
    }
    // [#47769] With no caller's write around it (the end of a batch, a repair) all of it is one.
    if (!inCallersWrite(this.txStore)) {
      return await asCallersWrite(this.txStore, false, () => SummariesAndExpansionFacet.recomputeSummaries.call(this, childObject, records, previous, execCtx, above));
    }
    // The elevation described above. Built once per call, spread from the
    // caller's context so transaction / tenant / timezone ride along.
    const systemCtx = { ...(execCtx ?? {}), isSystem: true } as ExecutionContext;
    const recs = Array.isArray(records) ? records : records ? [records] : [];
    const prevs = Array.isArray(previous) ? previous : previous ? [previous] : [];
    const failures: SummaryRecomputeFailure[] = [];
    const recordFailure = (desc: SummaryDescriptor, parentId: string, err: unknown): void => {
      // Retries exhausted (or a non-transient failure). Record it so the
      // caller can surface it — one parent's failure must not abort the
      // remaining parents' recompute.
      this.logger.warn('Roll-up summary recompute failed', {
        childObject, parentObject: desc.parentObject, parentId, field: desc.summaryField,
        error: (err as any)?.message,
      });
      failures.push({ childObject, parentObject: desc.parentObject, parentId, field: desc.summaryField, error: err });
    };

    // [#33795] Each parent the write touched is written ONCE, carrying all of
    // its summary fields — not once per field. And a batch costs one
    // aggregate per descriptor, and one more to check it after the writes
    // (#46117) — not one per parent: every descriptor's value
    // for every touched parent is computed first (one grouped aggregate per
    // descriptor), then the parents are written. The values are the ones the
    // per-parent loop computed: the same aggregate function over the same
    // child rows, the same empty-set fallback. A summary over a summary still
    // recomputes in dependency order — each parent write is an engine
    // `update`, whose own recompute visits that parent's parents.
    type ParentWrite = { parentObject: string; parentId: string; descs: SummaryDescriptor[] };
    const writes = new Map<string, ParentWrite>();
    const idsByDesc = new Map<SummaryDescriptor, string[]>();
    for (const desc of descriptors) {
      const ids = new Set<string>();
      for (const r of recs) { const v = r?.[desc.fkField]; if (v != null && v !== '') ids.add(String(v)); }
      for (const p of prevs) { const v = p?.[desc.fkField]; if (v != null && v !== '') ids.add(String(v)); }
      if (above) {
        for (const id of ids) {
          const total = `${desc.parentObject}|${desc.summaryField}|${id}`;
          if (above.has(total)) ids.delete(id);
          above.add(total);
        }
      }
      if (ids.size === 0) continue;
      idsByDesc.set(desc, [...ids]);
      for (const parentId of ids) {
        // An object name is snake_case, so its first `|` ends it.
        const key = `${desc.parentObject}|${parentId}`;
        let write = writes.get(key);
        if (!write) { write = { parentObject: desc.parentObject, parentId, descs: [] }; writes.set(key, write); }
        write.descs.push(desc);
      }
    }
    if (writes.size === 0) return failures;
    // [#48270] In an open transaction the parents, and those above them, are
    // locked in the one order every save keeps, before the first is written.
    // The check of the totals above (`above`) takes no lock.
    if (!above) {
      try {
        await withTransientRetry(() => holdParentsInOrder(this.facade, [...writes.values()], systemCtx), this.summaryRetryOptions);
      } catch (err) {
        // None was written: told as the write of each would have told it.
        for (const { parentId, descs } of writes.values()) for (const desc of descs) recordFailure(desc, parentId, err);
        return failures;
      }
    }

    // Computing every value before the first write is sound only while no
    // write can move a row an aggregate read. The aggregates read
    // `childObject` rows; a parent write moves its own object's rows and,
    // through its own recompute, its ancestors' along the summary graph. So
    // a graph that leads from a parent back to `childObject` — a roll-up
    // over its own object, or a cycle across objects — keeps the per-parent
    // order, each parent's aggregates read just before its write, as the
    // per-parent loop read them: there, an earlier parent's write could move
    // a later parent's child rows.
    const reachesChild = (): boolean => {
      const seen = new Set<string>();
      const queue = [...new Set([...writes.values()].map((w) => w.parentObject))];
      while (queue.length > 0) {
        const object = queue.shift()!;
        if (object === childObject) return true;
        if (seen.has(object)) continue;
        seen.add(object);
        for (const up of this.getSummaryDescriptors(object)) queue.push(up.parentObject);
      }
      return false;
    };

    // Retry a transient failure (a turso `fetch failed` on the parent
    // aggregate/update) with backoff — a network blip here used to leave
    // the parent summary silently stale (framework#3147).
    const writeParent = (parentObject: string, parentId: string, fields: Record<string, unknown>) => withTransientRetry(
      () => this.update(
        parentObject,
        { id: parentId, ...fields },
        { context: systemCtx, [SUMMARY_RECOMPUTE_WRITE]: true } as any,
      ), this.summaryRetryOptions);

    // [#46412] The parents that seem to store their totals already. An answer
    // that does not come leaves none out: each is written.
    const unmovedOf = async <P extends ComputedParent>(parents: readonly P[]): Promise<Map<P, Record<string, unknown> | undefined>> => {
      try {
        return await withTransientRetry(() => seemUnmoved(this.facade, parents, systemCtx, above !== undefined), this.summaryRetryOptions);
      } catch (err) {
        this.logger.warn('Roll-up summary: what its parent records store could not be read, so each is written', {
          childObject, error: (err as any)?.message,
        });
        return new Map();
      }
    };
    // The parents left alone, with the row they were read as.
    const leftAlone = new Map<ComputedParent, Record<string, unknown>>();
    // What the parent answers once its totals stand: its row when it stores
    // them already, else the row the write leaves.
    const storeTotals = async (parent: ComputedParent, unmoved: ReadonlyMap<ComputedParent, Record<string, unknown> | undefined>): Promise<unknown> => {
      if (unmoved.has(parent)) {
        const row = unmoved.get(parent) ?? await withTransientRetry(() => heldUnmoved(this.facade, parent, systemCtx), this.summaryRetryOptions);
        if (row) {
          leftAlone.set(parent, row);
          return row;
        }
      }
      return await writeParent(parent.parentObject, parent.parentId, parent.fields);
    };
    // The roll-ups that read a figure of `parent` just computed: those its
    // write would have recomputed.
    const linksAbove = (parentObject: string, fields: Readonly<Record<string, unknown>>) => summaryKeysMoved(this.getSummaryDescriptors(parentObject), fields, this._registry.getObject(parentObject));
    // Check the totals above the parents left alone, one check for all of one
    // object. A failure is told of the parents it is above, as the write of
    // each would have told it.
    const checkAbove = async (failed: (parent: ComputedParent, err: unknown) => void): Promise<void> => {
      for (const parentObject of new Set([...leftAlone.keys()].map((parent) => parent.parentObject))) {
        const below = [...leftAlone].filter(([parent]) => parent.parentObject === parentObject && parent.links.length > 0);
        if (below.length === 0) continue;
        try {
          const stale = await SummariesAndExpansionFacet.recomputeSummaries.call(
            this, parentObject, below.map(([parent, row]) => Object.fromEntries(parent.links.map((link) => [link, row[link]]))), undefined, systemCtx, above ?? new Set(),
          );
          if (stale.length === 0) continue;
          const up = this.getSummaryDescriptors(parentObject);
          for (const [parent, row] of below) {
            const own = stale.filter((failure) => up.some((desc) => desc.parentObject === failure.parentObject && desc.summaryField === failure.field && String(row[desc.fkField]) === failure.parentId));
            if (own.length > 0) failed(parent, new SummaryRecomputeError(own, row));
          }
        } catch (err) {
          for (const [parent] of below) failed(parent, err);
        }
      }
      leftAlone.clear();
    };

    // [#44986] A roll-up without a parent record has no total to keep, so it
    // does not fail the child's write: a cascade can remove the parent before
    // its children, and a stored link can name a record that is not there. The
    // read runs where the write ran, so a parent of another organization is
    // absent too, and the answer does not tell the two apart. A parent that is
    // there keeps the failure (a hook of it can answer "not found" about some
    // other record), and so does one that cannot be read.
    const parentIsAbsent = async (parentObject: string, parentId: string, err: unknown): Promise<boolean> => {
      if ((err as { code?: unknown } | null)?.code !== 'RECORD_NOT_FOUND') return false;
      try {
        if (await this.facade.findOne(parentObject, { where: { id: parentId }, fields: ['id'], context: systemCtx })) return false;
      } catch (readErr) {
        // Not an answer: the write's own failure is recorded below.
        this.logger.warn('Roll-up summary: whether its parent record exists could not be read', {
          childObject, parentObject, parentId, error: (readErr as any)?.message,
        });
        return false;
      }
      this.logger.debug('Roll-up summary not recomputed: it has no parent record', { childObject, parentObject, parentId });
      return true;
    };

    // One parent — a single-row write — asks today's one-parent aggregate,
    // statement for statement. Several ask one grouped aggregate per chunk of
    // ids. Both read the computation `summary-aggregate.ts` owns (#6063).
    const totalsNow = (desc: SummaryDescriptor, parentIds: string[]) => withTransientRetry(async () => {
      if (parentIds.length === 1) {
        return new Map([[parentIds[0], await aggregateSummaryValue(this.facade, desc, parentIds[0], systemCtx)]]);
      }
      return await aggregateSummaryValues(this.facade, desc, parentIds, systemCtx);
    }, this.summaryRetryOptions);

    // Every total in `asked`, less those that failed. [#46215] Totals of the
    // same rows of one parent are one question. When it fails, each is asked
    // alone, with its own retries and its own failure.
    const totalsOf = async (asked: ReadonlyMap<SummaryDescriptor, string[]>, failed: (desc: SummaryDescriptor, parentIds: string[], err: unknown) => void) => {
      const found = new Map<SummaryDescriptor, Map<string, unknown>>();
      const together = new Map<string, { parentId: string; descs: SummaryDescriptor[] }>();
      for (const [desc, [parentId, another]] of asked) {
        if (parentId === undefined || another !== undefined) continue;
        const key = `${parentId}|${summaryRowsKey(desc)}`;
        const same = together.get(key) ?? { parentId, descs: [] };
        same.descs.push(desc);
        together.set(key, same);
      }
      for (const { parentId, descs } of together.values()) {
        if (descs.length < 2) continue;
        try {
          const totals = await aggregateSummaryValuesTogether(this.facade, descs, parentId, systemCtx);
          descs.forEach((desc, at) => found.set(desc, new Map([[parentId, totals[at]]])));
        } catch { /* asked one by one */ }
      }
      for (const [desc, parentIds] of asked) {
        if (found.has(desc)) continue;
        try {
          found.set(desc, await totalsNow(desc, parentIds));
        } catch (err) {
          failed(desc, parentIds, err);
        }
      }
      return found;
    };

    // [#46117] A save beside this one can have moved a total between the read
    // of it and the write. So each is read again after the write, and written
    // again if it moved and nobody else has written it since.
    const settle = (written: WrittenTotals[], failed: (parent: WrittenTotals, desc: SummaryDescriptor, err: unknown) => void) => settleTotals(written, {
      read: totalsOf,
      stored: async (parentObject, parentId, fields) => (await this.facade.findOne(parentObject, { where: { id: parentId }, fields: ['id', ...fields], context: systemCtx })) as Record<string, unknown> | null,
      write: async (parentObject, parentId, fields) => {
        try {
          return (await writeParent(parentObject, parentId, fields)) ?? null;
        } catch (err) {
          if (await parentIsAbsent(parentObject, parentId, err)) return undefined;
          throw err;
        }
      },
      failed,
    });

    if (reachesChild()) {
      for (const { parentObject, parentId, descs } of writes.values()) {
        const fields: Record<string, unknown> = {};
        const computed: SummaryDescriptor[] = [];
        for (const desc of descs) {
          try {
            // The aggregate — parent-FK match ANDed with the optional
            // per-summary filter, empty-set fallback included — is
            // `aggregateSummaryValue` (#6063), where the insert-time seed and
            // the one-off NULL backfill read the identical computation.
            fields[desc.summaryField] = await withTransientRetry(
              () => aggregateSummaryValue(this.facade, desc, parentId, systemCtx), this.summaryRetryOptions,
            );
            computed.push(desc);
          } catch (err) {
            recordFailure(desc, parentId, err);
          }
        }
        if (computed.length === 0) continue;
        let answered: unknown;
        try {
          const parent: ComputedParent = { parentObject, parentId, fields, links: linksAbove(parentObject, fields) };
          answered = await storeTotals(parent, await unmovedOf([parent]));
        } catch (err) {
          if (await parentIsAbsent(parentObject, parentId, err)) continue;
          for (const desc of computed) recordFailure(desc, parentId, err);
          continue;
        }
        const totals = new Map(computed.map((desc) => [desc, fields[desc.summaryField]]));
        if (!above || leftAlone.size === 0) await settle([{ parentObject, parentId, totals, answered }], (_parent, desc, err) => recordFailure(desc, parentId, err));
        await checkAbove((_parent, err) => { for (const desc of computed) recordFailure(desc, parentId, err); });
      }
      return failures;
    }

    const values = await totalsOf(idsByDesc, (desc, parentIds, err) => {
      for (const parentId of parentIds) recordFailure(desc, parentId, err);
    });
    // [#44313] Each parent's failures are kept apart until all have run, so the
    // caller reads them in the order of the parents whichever ended first.
    const queue = [...writes.values()].map((write) => {
      const computed = write.descs.filter((desc) => values.has(desc));
      const fields = Object.fromEntries(computed.map((desc) => [desc.summaryField, values.get(desc)!.get(write.parentId)]));
      return { ...write, computed, fields, links: linksAbove(write.parentObject, fields), failed: [] as Array<[SummaryDescriptor, unknown]> };
    });
    // [#46525] A new line can say by itself that its total moves.
    const moved = previous === NEWLY_INSERTED ? sumsMovedByNewLines(queue, recs) : undefined;
    const unmoved = await unmovedOf(queue.filter((parent) => parent.computed.length > 0 && !moved?.has(parent)));
    const written = new Map<WrittenTotals, (typeof queue)[number]>();
    const writeOne = async (parent: (typeof queue)[number]): Promise<void> => {
      const { parentObject, parentId, computed, fields, failed } = parent;
      if (computed.length === 0) return;
      try {
        const answered = await storeTotals(parent, unmoved);
        if (above && leftAlone.has(parent)) return;
        written.set({ parentObject, parentId, totals: new Map(computed.map((desc) => [desc, fields[desc.summaryField]])), answered }, parent);
      } catch (err) {
        if (await parentIsAbsent(parentObject, parentId, err)) return;
        // The one write carried every field below, so each is as stale as
        // the write left it: one failure per field, as before.
        for (const desc of computed) failed.push([desc, err]);
      }
    };
    const turns = queue.values();
    const inTurn = async (): Promise<void> => { for (const write of turns) await writeOne(write); };
    const objects = new Set(queue.map((write) => write.parentObject));
    const atOnce = queue.length > 1 && writeTransactionOf(this, execCtx) === undefined && parentsAreIndependent(this, objects, descriptors)
      ? Math.min(PARENTS_AT_ONCE, queue.length) : 1;
    await Promise.all(Array.from({ length: atOnce }, inTurn));
    await settle([...written.keys()], (parent, desc, err) => { written.get(parent)?.failed.push([desc, err]); });
    await checkAbove((left, err) => { for (const parent of queue) if (parent === left) for (const desc of parent.computed) parent.failed.push([desc, err]); });
    for (const { parentId, failed } of queue) for (const [desc, err] of failed) recordFailure(desc, parentId, err);
    return failures;
  }

  /**
   * [#33795] The body of `ObjectQL#deferSummaryRecompute`: run `callback` as
   * ONE batch for roll-up summaries. Every `summary` recompute a write inside
   * it would run is recorded instead, and runs once when the callback
   * settles: per child object and caller, one grouped aggregate per summary
   * field per id chunk, one write per parent and the aggregate once more to
   * check it (a roll-up cycle keeps its per-parent order), instead of one
   * recompute per row. Optional on
   * `IObjectQLEngine` by ruling 6922040858;
   * the bulk update doors probe for it.
   *
   * Entered and left by the engine, as `ObjectQL#transaction` is: there is no
   * begin and end pair to leave unbalanced. A nested call JOINS the open
   * scope, and the outermost call runs the recompute.
   *
   * Only the roll-up recompute moves. Each write's hooks, validation, audit
   * and realtime run where they run outside a scope. A summary field a rule
   * reads is never deferred (ruling 6928862195 B, `summary-rule-reads.ts`):
   * its recompute runs after each row, inside the scope, so the next row's
   * rule, and a rule of the parent judging the recompute's own write, reads
   * what one-by-one writes would have it read, for every summary function. A hook or flow step that reads a parent's summary during the
   * batch reads the value from before the batch, as it does during a
   * multi-row insert.
   *
   * Every way out recomputes, over every write recorded:
   *
   * - the callback resolves and every parent recomputes: its result;
   * - the callback resolves and a parent cannot be recomputed (after the
   *   transient retries): `SummaryRecomputeError` (`ERR_SUMMARY_RECOMPUTE`),
   *   `written` the callback's result — the writes are stored, the named
   *   summaries are stale, as when a single write's recompute fails;
   * - the callback throws: the recompute still runs, for the writes that
   *   landed before the throw, and the callback's error is rethrown; a
   *   recompute failure there is logged, as each one is.
   *
   * Called inside a `transaction`, the recompute runs inside it, before
   * the commit, and a caller that lets the refusal escape rolls the batch back.
   * Only writes under the transaction the scope was opened in are deferred.
   * A write under another transaction opened within the scope (a hook's
   * `ctx.api.transaction`, an atomic batch reached from inside a non-atomic
   * one) recomputes at once, inside that transaction, as outside any scope:
   * that transaction may commit before the scope ends, and its recompute
   * belongs before its commit. [ADR-0172 D2] A savepoint a write has inside the
   * scope's transaction is not another one: its writes are deferred with the
   * rest, and rolled back it takes nothing of the others with it
   * (`summary-batch-owed.ts`).
   * A write recorded after the callback settled (work it started and did not
   * await) recomputes at once.
   *
   * [#44239] `options.readsCurrent` keeps the sentence above about a hook or
   * flow step from being true of this scope: an operation that could read a
   * pre-batch value first runs what is pending
   * ({@link SummariesAndExpansionFacet.runInSummaryBatch}). The outermost
   * call's option is the scope's.
   */
  static async deferSummaryRecompute<T>(this: Pick<SummariesAndExpansionHost, '_registry' | 'facade' | 'getOwnedSummaryDescriptors' | 'getSummaryDescriptors' | 'isClosedUnitHandle' | 'logger' | 'summaryBatchStore' | 'summaryIndex' | 'summaryRetryOptions' | 'txStore' | 'update'>, callback: () => Promise<T>, options?: { readsCurrent?: boolean; hook?: boolean }): Promise<T> {
    // A nested call joins the open scope: the outermost one runs the recompute.
    const open = this.summaryBatchStore.getStore();
    const outer = open && !open.closed ? open : undefined;
    const transaction = writeTransactionOf(this, undefined);
    // [#46908] A hook joins a scope that reads the values from before it (rulings
    // 6922040858, 6928862195). Outside a transaction each write commits by itself, with its totals.
    if (options?.hook ? transaction === undefined || outer?.readsCurrent === false : outer) return await callback();

    const owes = new OwedRollUps(true);
    const scope: SummaryBatchScope = {
      closed: false, transaction, owed: new Map([[transaction, owes]]),
      readsCurrent: options?.readsCurrent === true || options?.hook === true,
      ...(options?.hook ? { hook: { outer } } : {}),
      converted: new Map(), conversionsEnded: 0, accessReads: new Map(),
      storingTogether: async (object, insert) => {
        const together = scope.together = { object, watched: scope.readsCurrent && this.getSummaryDescriptors(object).length > 0, told: false };
        try {
          const stored = await insert();
          // A hook of the platform may have swallowed the refusal.
          if (together.told) throw new RowsToldApartError(object);
          return stored;
        } catch (error) {
          // [#46004] A hook whose own read was refused here throws an error of its own.
          throw together.told ? new RowsToldApartError(object) : error;
        } finally {
          scope.together = undefined;
          if (together.told && this.summaryIndex) toldApart.set(this.summaryIndex, (toldApart.get(this.summaryIndex) ?? new Set()).add(object));
        }
      },
      inSavepoint: (open, nested) => {
        const beside = outer?.inSavepoint(open, nested);
        const around = scope.owed.get(open);
        const own = new OwedRollUps(around?.records === true, around ?? owes);
        scope.owed.set(nested, own);
        return {
          released: async () => {
            await beside?.released();
            scope.owed.delete(nested);
            own.release();
            // Work nobody waited for: the scope's own run is over.
            if (scope.closed) await runRecorded(this, owes);
          },
          undone: () => {
            beside?.undone();
            scope.owed.delete(nested);
            // What the scope learned of rows and rules written in there is not so.
            endConversions(scope);
            scope.accessReads.clear();
          },
        };
      },
      settle: async () => {
        await outer?.settle();
        await settleEarly(this, scope, () => scope.readsCurrent);
      },
      beforeRawCommand: async () => {
        await outer?.beforeRawCommand();
        if (scope.together?.watched) { scope.together.told = true; throw new RowsToldApartError(scope.together.object); }
        await settleEarly(this, scope, () => scope.readsCurrent || pendingConverts(this, scope));
        endConversions(scope);
        scope.accessReads.clear();
      },
      rowConverted: (object, id, image, filled, execCtx) => {
        if (scope.closed || id === undefined || id === null || !scope.owed.get(writeTransactionOf(this, execCtx))?.records) return;
        const passed = new Set<string>();
        for (const amount of convertingAmountsOf(this, object)) if (conversionsPassed(amount, image, filled)) passed.add(amount.amountField);
        if (passed.size > 0) scope.converted.set(convertedRowKey(object, id, execCtx), passed);
      },
      around: async (op, executor) => {
        if (!outer || outer.closed) return await SummariesAndExpansionFacet.runInSummaryBatch.call(this, scope, op, executor);
        // The scope around it first: what it holds is older.
        await outer.beforeDriverRead(op);
        return await SummariesAndExpansionFacet.runInSummaryBatch.call(this, scope, op, () => outer.around(op, executor));
      },
      beforeDriverRead: async (op) => {
        await outer?.beforeDriverRead(op);
        await refuseToldApart(this, scope, op);
        await settleEarly(this, scope, () => readsPending(this, scope, op));
      },
    };
    // The recorded recomputes, run once the callback has settled — outside
    // the scope, so each parent write recomputes ITS parents at once, in
    // dependency order, as a multi-row write's recompute always has. Inside
    // the caller's transaction when there is one: this runs before the
    // caller's commit.
    const recompute = async (): Promise<SummaryRecomputeFailure[]> => {
      scope.closed = true;
      // [#46908] As a write by a hook inside that scope: what it holds first, then this, outside both.
      if (outer && owes.pending().length > 0 && outer.owed.has(transaction)) await outer.settle();
      if (options?.hook) await outsideScope(this, scope, () => runRecorded(this, owes));
      else await runRecorded(this, owes);
      return owes.failures;
    };

    const release = scope.readsCurrent ? countReadsCurrentScope() : undefined;
    let result: T;
    try {
      result = await this.summaryBatchStore.run(scope, () => (options?.hook ? runAsHookScope(callback) : scope.readsCurrent ? runOutsideHookBody(callback) : callback()));
    } catch (err) {
      // Every way out recomputes: rows written before the throw keep their
      // writes, so their parents are recomputed; each failure is already
      // logged where it happened. The callback's own error is the answer.
      try {
        await recompute();
      } catch (recomputeErr) {
        this.logger.warn('Roll-up summary recompute at the end of a failed batch failed', { error: (recomputeErr as any)?.message });
      }
      throw err;
    } finally {
      release?.();
    }
    const failures = await recompute();
    // The callback's writes are stored; only roll-ups are stale. The same
    // refusal a single write throws, its `written` the callback's result.
    if (failures.length > 0) throw new SummaryRecomputeError(failures, result);
    return result;
  }

  /**
   * [#44239] Run `executor`, the own work of one operation, with the open
   * roll-up batch scope in mind (`executeWithMiddleware` calls it, through
   * {@link SummaryBatchScope.around}, for every operation while a scope is open):
   *
   * - A delete of a row that holds roll-ups, a permanent one too, runs what is pending first, and
   *   then runs OUTSIDE the scope. Its cascade deletes the child rows before
   *   the row itself, and each child's recompute must land while the parent
   *   is still there: recorded for the end, it found no parent and refused
   *   the whole batch.
   * - In a `readsCurrent` scope, any other operation that could read the
   *   pre-batch value runs what is pending first ({@link needsPendingRollUps}).
   *
   * The early run is outside the scope too, so a chain of summaries is whole
   * when it returns. A parent it could not recompute is reported when the
   * scope ends, as one the end could not: a hook that swallows errors cannot
   * lose it.
   */
  static async runInSummaryBatch(this: Pick<SummariesAndExpansionHost, '_registry' | 'facade' | 'getOwnedSummaryDescriptors' | 'getSummaryDescriptors' | 'isClosedUnitHandle' | 'logger' | 'summaryBatchStore' | 'summaryIndex' | 'summaryRetryOptions' | 'txStore' | 'update'>, scope: SummaryBatchScope, op: OperationContext, executor: () => Promise<any>): Promise<any> {
    const deletes = op.operation === 'delete' || op.operation === 'purge';
    const deletesParent = deletes && this.getOwnedSummaryDescriptors(op.object).length > 0;
    await refuseToldApart(this, scope, op);
    await settleEarly(this, scope, () => deletesParent || readsPending(this, scope, op));
    if (deletesParent) return await outsideScope(this, scope, executor);
    const writes = deletes || op.operation === 'insert' || op.operation === 'update';
    if (!writes) return await executor();
    const work = () => (scope.readsCurrent ? runAsEngineWork(executor) : executor());
    if (isConversionInput(op.object)) {
      // What is pending converts at the rate its lines were saved under.
      await settleEarly(this, scope, () => pendingConverts(this, scope));
      endConversions(scope);
      try { return await work(); } finally { endConversions(scope); }
    }
    if (op.object === SHARING_RULES) {
      try { return await work(); } finally { scope.accessReads.clear(); }
    }
    if (convertingAmountsOf(this, op.object).size === 0) return await work();
    if (op.operation === 'insert') {
      // An insert converts every amount of its rows, so the stored rows say
      // which passed, unless a hook has moved a rate or a row since.
      const ended = scope.conversionsEnded;
      const result = await work();
      if (ended === scope.conversionsEnded) for (const row of [result].flat()) if (row && typeof row === 'object') scope.rowConverted(op.object, row.id, row, row, op.context);
      return result;
    }
    // An update converts for itself, from the row it is about to store, and
    // says so (`engine-update.ts`). That stands only once the row is stored,
    // and only if no hook on the way moved a rate or a row.
    await settleEarly(this, scope, () => pendingConverts(this, scope));
    // No usable id: the update selects its rows by a filter, so every proof ends.
    const id = (op.data as { id?: unknown } | undefined)?.id;
    const row = id ? convertedRowPrefix(op.object, id) : undefined;
    endConversions(scope, row);
    const ended = scope.conversionsEnded;
    let stored = false;
    try {
      const result = await work();
      stored = ended === scope.conversionsEnded;
      return result;
    } finally {
      if (!stored) endConversions(scope, row);
    }
  }

  /**
   * Post-process expand: resolve lookup/master_detail fields by batch-loading related records.
   * 
   * This is a driver-agnostic implementation that uses secondary queries ($in batches)
   * to load related records, then injects them into the result set.
   * 
   * @param objectName - The source object name
   * @param records - The records returned by the driver
   * @param expand - The expand map from QueryAST (field name → nested QueryAST)
   * @param depth - Current recursion depth (0-based)
   * @returns Records with expanded lookup fields (IDs replaced by full objects)
   */
  static async expandRelatedRecords(this: Pick<SummariesAndExpansionHost, '_registry' | 'expandRelatedRecords' | 'find' | 'isClosedUnitHandle' | 'logger' | 'serveReferenceNames' | 'txStore'>, objectName: string, records: any[], expand: Record<string, QueryAST>, depth: number = 0, execCtx?: ExecutionContext): Promise<any[]> {
    if (!records || records.length === 0) return records;
    if (depth >= ObjectQL.MAX_EXPAND_DEPTH) return records;

    const objectSchema = this._registry.getObject(objectName);
    // If no schema registered, skip expand — return raw data
    if (!objectSchema || !objectSchema.fields) return records;

    // [objectstack#42686] Two passes. The first judges every requested field —
    // the wire-spelling refusal, the reference gate, the target, the ids each
    // carries — in the caller's order, before anything is read, so a refused
    // spelling still refuses the whole call. The second reads. A record page's
    // follow-up asks a dozen of these per related list, and the second pass used
    // to await one full `find` per field in series; it now runs the reads
    // concurrently (in series inside a transaction, see below) and reads a
    // target ONCE for every field that asks it the same question (see
    // `expansionReadKey`).
    const plans: Array<{ fieldName: string; fieldDef: any; referenceObject: string; nestedAST: QueryAST; uniqueIds: any[] }> = [];
    for (const [fieldName, nestedAST] of Object.entries(expand)) {
      // [#4371] The nested AST is caller-authored too: a wire spelling inside
      // `expand: { rel: { sort } }` used to be silently dropped exactly like
      // the top-level bag (this loop reads only canonical keys). Same
      // rejection, scoped to the four wire-only pairs — the nested shape is a
      // QueryAST, not an option bag, so the option-key gate does not apply.
      if (nestedAST && typeof nestedAST === 'object') {
        for (const slot of ENGINE_WIRE_ONLY_SLOTS) {
          for (const alias of slot.aliases) {
            if ((nestedAST as Record<string, unknown>)[alias] != null) {
              throw new Error(
                `expand['${fieldName}'] on '${objectName}' does not accept '${alias}': it is a wire ` +
                `spelling of '${slot.canonical}', folded by the RPC/protocol layer — a direct engine ` +
                `call bypasses that fold, so the value would be silently dropped, not applied. Pass ` +
                `'${slot.canonical}' (${WIRE_ONLY_CANONICAL_SHAPES[slot.canonical] ?? 'the canonical QueryAST shape'}) instead.`,
              );
            }
          }
        }
      }
      const fieldDef = objectSchema.fields[fieldName];

      // Skip if field not found or not a relationship type.
      //
      // `user` is a lookup specialized to sys_user and `tree` is a hierarchical
      // self-reference — both carry the same `reference` + id storage, so both
      // expand through this exact path (single or multiple).
      //
      // [#4226] The membership test is `REFERENCE_VALUE_TYPES` — the spec's own
      // list of types whose value "points at another record … the related record
      // object in expanded form" — rather than a hand-copied `!==` chain. The
      // chain had drifted: it omitted `tree`, so a `$expand` of a hierarchy
      // field returned the raw parent id and rendered as a bare placeholder,
      // while `field-value.zod.ts` and objectui's `EXPANDABLE_FIELD_TYPES` both
      // declared it expandable. Reading the shared set is what stops the
      // protocol's expand gate (which validates against the same set) from ever
      // admitting a field this loop then silently skips.
      //
      // [cloud#983] The TARGET comes from `referenceTargetOf` for that same
      // anti-drift reason. A raw `fieldDef.reference` read made `{ type:
      // 'user' }` (no `reference`) targetless here AND at the gate — but
      // `user`'s target is fixed BY THE TYPE (`sys_user`; `Field.user()` takes
      // no target argument), so the field was fully specified and the request
      // was refused `400 … declares no target object`. Both sides now ask the
      // one function what a reference field points at.
      if (!fieldDef) continue;
      if (!REFERENCE_VALUE_TYPES.has(fieldDef.type)) continue;
      const referenceObject = referenceTargetOf(fieldDef);
      if (!referenceObject) continue;
      // [#24358] ⛔ A reference into the stored-metadata-body family is never
      // expanded, at any depth and for any caller. The family's projection runs
      // at its doors and only for the object a request names, so this sub-read
      // would nest the stored body and its content hash unprojected under the
      // requested rows — material the family's own door withholds from the same
      // reader. The field keeps the stored id, the answer a reference the
      // caller may not expand gets (an unexposed target, #22661, or a refused
      // sub-read, below), so it says nothing about the row.
      if (isStoredMetadataBodyObject(referenceObject)) continue;

      // Collect all foreign key IDs from records (handle both single and multiple values)
      const allIds: any[] = [];
      for (const record of records) {
        const val = record[fieldName];
        if (val == null) continue;
        if (Array.isArray(val)) {
          allIds.push(...val.filter((id: any) => id != null));
        } else if (typeof val === 'object') {
          // Already expanded — skip
          continue;
        } else {
          allIds.push(val);
        }
      }

      // De-duplicate IDs
      const uniqueIds = [...new Set(allIds)];
      if (uniqueIds.length === 0) continue;
      plans.push({ fieldName, fieldDef, referenceObject, nestedAST, uniqueIds });
    }

    // [objectstack#42686] Fields that point at the same target with the same
    // sub-read (filter, projection, order and nested expand) share ONE read over
    // the union of their ids. Nothing about the read changes but the id list:
    // the same `this.find`, the same `__expandRead` context, the same
    // projection — so the referenced object's CRUD gate, RLS and FLS judge the
    // merged batch row by row exactly as they judged each field's own batch, and
    // a row one field may not see is not one another field may. A field whose
    // sub-read differs in any of those keys keeps a read of its own.
    const groups = new Map<string, { referenceObject: string; nestedAST: QueryAST; members: typeof plans }>();
    for (const plan of plans) {
      const key = expansionReadKey(plan.referenceObject, plan.nestedAST);
      const group = groups.get(key);
      if (group) group.members.push(plan);
      else groups.set(key, { referenceObject: plan.referenceObject, nestedAST: plan.nestedAST, members: [plan] });
    }

    // [objectstack#42686] Concurrent only outside a transaction. Every group's
    // `find` runs on the caller's context, so inside a unit of work each one
    // carries the same transaction handle to the driver — and a driver may not
    // take two operations on one handle at once (MongoDB refuses parallel
    // operations inside one transaction's ClientSession). Each group catches
    // its own failure below, so that refusal would not surface: the expansion
    // would silently fall back to bare ids. Inside a transaction the groups are
    // read one after another, as before #42686; outside one they overlap. The
    // transaction is read the way `buildDriverOptions` reads it
    // (`writeTransactionOf`): the context's own open handle, else the ambient one.
    const readGroup = async ({ referenceObject, nestedAST, members }: { referenceObject: string; nestedAST: QueryAST; members: typeof plans }): Promise<void> => {
      const uniqueIds = members.length === 1
        ? members[0].uniqueIds
        : [...new Set(members.flatMap((member) => member.uniqueIds))];
      // Batch-load related records using $in query
      try {
        // Constrain the batch to the collected FK ids. When the nested expand
        // AST carries its own `where`, AND-merge it via an explicit `$and`
        // group rather than spreading keys onto the id filter: a shallow spread
        // would clobber the `id` constraint (if the nested filter also keys
        // `id`) and is ambiguous when the nested filter is a top-level `$or` /
        // `$and`. The `$and` wrapper is correct for every FilterCondition shape.
        const idFilter = { id: { $in: uniqueIds } };
        const where = nestedAST.where
          ? { $and: [idFilter, nestedAST.where] }
          : idFilter;

        // [#2850] Resolve the referenced object through the engine's own read
        // path (`this.find`) rather than the raw driver, so the security
        // middleware applies the REFERENCED object's RLS + FLS to the expanded
        // batch — not merely tenant isolation. A single `find` over the
        // collected `id $in [...]` batch re-enters the middleware exactly once
        // (no N+1), preserving the batched load. `nestedAST.limit/offset` are
        // still intentionally NOT forwarded: this path batch-loads every
        // parent's related records in one query, so a *per-parent* limit/offset
        // can't be expressed — a global cap would silently drop records other
        // parents need. Paginate by querying the related object directly.
        //
        // The `__expandRead` marker (set here, never from client input —
        // `executionContext` is server-built) tells the security layer this is
        // an expansion sub-read. It does NOT relax that layer: since #7626 the
        // referenced object takes the FULL treatment — CRUD gate,
        // requiredPermissions, RLS and FLS — so you may expand only rows you
        // could have read directly. (#2850 shipped a waiver for "public"
        // referenced objects; it keyed on an axis almost no object declares and
        // never checked the caller's grants, so it disclosed private records to
        // callers the gate had already refused.) A refusal is caught below and
        // the bare FK id is retained, which is why the parent read still
        // succeeds. `expand` is intentionally omitted from this query so `find`
        // does not re-expand — nested relations recurse below under the depth
        // guard.
        //
        // [#7537] The join key is MACHINERY, not a caller-chosen column. This
        // sub-read's projection is forwarded from `nestedAST.fields`, and the
        // map built below is keyed on `rec.id` — so a nested projection that did
        // not name `id` returned rows carrying no `id`, built an EMPTY map, and
        // fell through the `recordMap.get(...) ?? val` injection, writing the
        // original foreign key back. The expansion was then indistinguishable
        // from never having been requested: `200`, and the field still holds a
        // valid-looking id.
        //
        // The failing spelling is the one the platform itself PRESCRIBES: both
        // `FIELD_NODE_OBJECT_FORM_REMOVED` and `QUERY_JOINS_REMOVED`
        // (`query.zod.ts`) tell authors migrating off the retired nested-select
        // object form and off `query.joins` to write
        // `expand: { owner: { object: 'user', fields: ['name'] } }`. Refusing the
        // mismatch would turn two retirement messages' own migration target into
        // an error, so the prescribed form is made to WORK instead: `id` is added
        // to the sub-read unconditionally and stripped back out of the emitted
        // nested record when the caller did not ask for it.
        //
        // `id` is the only join key there is, literally: `referenceTargetOf`
        // yields the target OBJECT and a reference field carries no
        // target-column metadata, so the batch filter above is `{ id: { $in } }`
        // by construction. There is no configurable key to add instead.
        //
        // Only a driver that honours a projection exactly could ever show this —
        // `SqlDriver` emits `builder.select(query.fields)` verbatim, while
        // `InMemoryDriver.projectFields` force-adds `id` to every projection,
        // which is why mock/in-memory suites could not reach the defect and a
        // better-sqlite3 QA run (#7463) could.
        const nestedFields = Array.isArray(nestedAST.fields) && nestedAST.fields.length > 0
          ? nestedAST.fields
          : undefined;
        const joinKeyRequested = !nestedFields || nestedFields.includes('id');
        const relatedRecords = await this.find(
          referenceObject,
          {
            where,
            // [commit 74155c735] The `as any` these two carried is gone: `find` takes the
            // author state now, and the parsed nodes a `QueryAST` holds are
            // valid author input (a present `order` is legal to write).
            ...(nestedAST.fields
              ? { fields: joinKeyRequested ? nestedAST.fields : [...nestedFields!, 'id'] }
              : {}),
            ...(nestedAST.orderBy ? { orderBy: nestedAST.orderBy } : {}),
            context: { ...(execCtx ?? {}), __expandRead: true } as ExecutionContext,
          },
        ) ?? [];

        // Build a lookup map: id → record
        const recordMap = new Map<string, any>();
        for (const rec of relatedRecords) {
          const id = rec.id;
          if (id != null) recordMap.set(String(id), rec);
        }

        // Recursively expand nested relations if present
        if (nestedAST.expand && Object.keys(nestedAST.expand).length > 0) {
          const expandedRelated = await this.expandRelatedRecords(
            referenceObject,
            relatedRecords,
            nestedAST.expand,
            depth + 1,
            execCtx,
          );
          // Rebuild map with expanded records
          recordMap.clear();
          for (const rec of expandedRelated) {
            const id = rec.id;
            if (id != null) recordMap.set(String(id), rec);
          }
        }

        // [#7537] Strip the join key back out when the caller did not name it.
        // It was added above for THIS function's own lookup, so the emitted
        // nested record carries exactly the columns the projection asked for —
        // the same contract a top-level `fields` gets. Deliberately AFTER the
        // recursive expand: that block rebuilds `recordMap` keyed on `rec.id`
        // and still needs the key present. Each related record is stripped once
        // here rather than per-parent, because one record object is injected
        // into every parent that points at it.
        if (!joinKeyRequested) {
          for (const rec of recordMap.values()) {
            if (rec && typeof rec === 'object') delete rec.id;
          }
        }

        // Inject expanded records back into the original result set, for
        // every field of the group.
        for (const { fieldName } of members) {
          for (const record of records) {
            const val = record[fieldName];
            if (val == null) continue;

            if (Array.isArray(val)) {
              record[fieldName] = val.map((id: any) => recordMap.get(String(id)) ?? id);
            } else if (typeof val !== 'object') {
              record[fieldName] = recordMap.get(String(val)) ?? val;
            }
            // If val is already an object, leave it as-is
          }
        }
      } catch (e) {
        // Graceful degradation: if expand fails, keep original IDs
        for (const { fieldName } of members) {
          this.logger.warn('Failed to expand relationship field; retaining foreign key IDs', {
            object: objectName,
            field: fieldName,
            reference: referenceObject,
            error: (e as Error).message,
          });
        }
      }

      // [#29460] `referenceNameVisible` (ruling 6574398310, letter B): the ids
      // the caller's own expansion above left bare are asked whether the
      // caller was REFUSED them, and a refused target is served by its name
      // and id only. Every other value keeps the answer the loop gave it. See
      // {@link serveReferenceNames}.
      for (const { fieldName, fieldDef } of members) {
        if ((fieldDef as { referenceNameVisible?: unknown }).referenceNameVisible === true) {
          await this.serveReferenceNames(objectName, records, fieldName, referenceObject, execCtx);
        }
      }
    };

    const groupList = Array.from(groups.values());
    if (writeTransactionOf(this, execCtx) !== undefined) {
      for (const group of groupList) await readGroup(group);
    } else {
      await Promise.all(groupList.map(readGroup));
    }

    return records;
  }
}

/**
 * [objectstack#42686] What makes two expansion sub-reads the SAME read: the
 * target object and every key of the nested AST that `expandRelatedRecords`
 * forwards to, or reads after, its `find` — the filter, the projection, the
 * order and the nested expand. The id list is not part of it (that is what
 * merging unions); `object`, which names the field the AST came from, is not
 * either, since the sub-read never reads it.
 */
function expansionReadKey(referenceObject: string, nestedAST: QueryAST): string {
  const ast = (nestedAST ?? {}) as Partial<QueryAST>;
  return JSON.stringify([
    referenceObject,
    ast.where ?? null,
    ast.fields ?? null,
    ast.orderBy ?? null,
    ast.expand ?? null,
  ]);
}
