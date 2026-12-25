// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0148 D2] The delete of one's OWN record, judged whole before its first
 * row goes.
 *
 * A person without the object's delete grant may delete a record they own
 * (`allowDeleteOwn`), and the record's own lines with it, a colleague's lines
 * included. The security middleware judges the record itself and says so on the
 * operation (`OperationContext.ownDeleteAdmission`). What else the delete takes
 * is known only here, once the engine has collected the cascade: so this
 * judges every other row of it, and everything outside it that would refuse,
 * while nothing has been removed yet.
 *
 * Judging as the walk goes would not do. A store without rollback keeps what a
 * refused walk had already removed, and this delete is offered to people who
 * may not delete the rows it would have lost.
 *
 * ## The lines
 *
 * A row is a line of the record when it is a `controlled_by_parent` detail
 * whose ONE access master (`controlledByParentMasterOf`) is the record or
 * another of its lines. Not every cascaded child is: a detail reached through a
 * second `master_detail` belongs to another record, and a child of a lookup
 * that declares `cascade` belongs to its own owner. Those are judged by the
 * caller's own right to delete them, as in any cascade.
 *
 * They are read from the rows the recycle bin has just captured, and only from
 * those: a row the entry does not hold cannot be brought back, so it is not a
 * line by this rule.
 *
 * ## The verdict on each row
 *
 * The same questions the walk's own delete of the row will meet, in the same
 * shape: the caller's read door, then the gates of `delete`, then the scoped
 * read of the rows. The gates are the middlewares registered with
 * `judgesDelete`, run with a `next()` that does nothing. A line is judged with
 * the object's delete grant stood in for (`OperationContext.cascadeDelete`),
 * and with nothing else: the right to edit the master, a row rule and a
 * required capability refuse it here as they would in the walk.
 *
 * What it cannot ask in advance is a hook, whose refusal needs the hook to run,
 * and a save that gives the record to somebody else while the walk runs, on a
 * store that does not hold the row. Those still come after the first removal,
 * and roll the delete back where the store can.
 *
 * ## What refuses from outside
 *
 * A `restrict`, or a required lookup that cannot be emptied, held by a row the
 * delete leaves standing. The walk meets those relation by relation, after it
 * has removed the lines before them, so each is asked here for every row of the
 * set. For a required multi-value lookup the question is what is left once ALL
 * the rows it names are gone.
 *
 * Nothing here writes, and nothing is waived: the walk that follows asks
 * every one of these questions again.
 */

import { controlledByParentMasterOf } from '@objectstack/spec/data';
import type { QueryAST, ServiceObject } from '@objectstack/spec/data';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { recordNotFoundError } from '@objectstack/core';
import type { CascadePlanningHost } from './engine-cascade-planning.js';
import { readDoorReturnsChunk } from './engine-cascade-planning.js';
import { nameRefusedCascadeChild } from './engine-delete-cascade.js';
import type { MiddlewareAndContextHost } from './engine-middleware-and-context.js';
import { cascadeMemberKey, cascadeSetAdd, cascadeSetHas, declaredMultiValued } from './engine-top-level.js';
import type { CascadeDeleteSet, OperationContext, OwnDeleteAdmission, OwnDeleteLine } from './engine-top-level.js';
import { ObjectQLStatics as ObjectQL } from './engine.js';
import type { ObjectQL as ObjectQLClass } from './engine.js';
import { withOperationTimezone } from './context-timezone.js';
import { securityResolversHost } from './engine-facet-hosts.js';
import { isExternalDriverFloor } from './external-driver-floor.js';
import { collectComposableReadableIds } from './filter-comparand-shape.js';
import { passFixedReadLeaves } from './fixed-read-leaf-seam.js';
import type { RecycleBinCapture } from './recycle-bin/capture.js';
import { ORGANIZATION_OBJECT } from './tenancy/system-write-organization.js';

/** The ownership anchor, as `applySystemFields` injects it. */
const OWNER_FIELD = 'owner_id';

/** What {@link judgeOwnDeleteSet} reads of the engine. */
export interface OwnDeleteSetJudgeHosts {
  /** The cascade's own readers: how a relation behaves, who references a row, what refuses. */
  readonly planning: Pick<CascadePlanningHost, '_registry' | 'buildDriverOptions' | 'cascadeRelationBehavior' | 'deleteRestrictedError' | 'fileReferenceCheckElevation' | 'find' | 'getDriver' | 'isTenantColumnSetNull' | 'logger' | 'probeReferencingRowsOfSet' | 'referenceProbeFilter' | 'validationMessageContext'>;
  /** The registered middlewares, of which the gates of `delete` are run. */
  readonly chain: Pick<MiddlewareAndContextHost, 'facade' | 'middlewares'>;
  /** What `delete()` itself refuses before any middleware runs. */
  readonly door: { assertWriteAllowed: ObjectQLClass['assertWriteAllowed']; enforceTransactionOrigin: ObjectQLClass['enforceTransactionOrigin'] };
}

/** One row of the cascade, its id as the row carried it. */
interface Member { object: string; id: string | number }

/**
 * Judge every row the delete of `root` takes, and every reference from outside
 * that would stop it. Throws the first refusal; otherwise records the lines on
 * `set` (`CascadeDeleteSet.ownLines`), which the walk reads.
 *
 * Runs inside the delete's own unit of work, on `context`, after the recycle
 * bin has captured the set and before the walk.
 */
export async function judgeOwnDeleteSet(
  hosts: OwnDeleteSetJudgeHosts,
  root: Member,
  set: CascadeDeleteSet,
  captured: RecycleBinCapture,
  admission: OwnDeleteAdmission,
  context: ExecutionContext | undefined,
): Promise<void> {
  const rows = captured.capturedRows ?? [];
  // The record as this unit of work reads it: given to somebody else since the
  // middleware asked, it is no longer the caller's to delete by this rule.
  const stored = rows.find((row) => row.object === root.object && row.id === String(root.id));
  if (stored === undefined || String(stored.values[OWNER_FIELD]) !== admission.ownerId) {
    if (admission.onlyBasis) throw admission.denied();
    return;
  }
  const objects: ServiceObject[] = hosts.planning._registry.getAllObjects();
  const lines = linesOf(hosts, root, rows);
  const line: OwnDeleteLine = { caller: admission.caller, delegator: admission.delegator };
  const members = membersOf(set, root);
  // Lines and other rows apart, per object, as the walk deletes them.
  const groups = new Map<string, { object: string; isLine: boolean; ids: Array<string | number> }>();
  for (const { object, id } of members) {
    if (object === root.object && String(id) === String(root.id)) continue;
    const isLine = cascadeSetHas(lines, object, id);
    const key = cascadeMemberKey(object, isLine);
    let group = groups.get(key);
    if (!group) { group = { object, isLine, ids: [] }; groups.set(key, group); }
    group.ids.push(id);
  }
  for (const { object, isLine, ids } of groups.values()) {
    for (let i = 0; i < ids.length; i += ObjectQL.REFERENCE_PROBE_BATCH) {
      const chunk = ids.slice(i, i + ObjectQL.REFERENCE_PROBE_BATCH);
      try {
        await judgeRows(hosts, object, chunk, context, isLine ? line : undefined);
      } catch (error) {
        // Worded for the person who asked to delete the record, as the walk words it.
        await nameRefusedCascadeChild(hosts.planning, object, chunk, error, context, async (asked) =>
          asked.length > 0 && await readDoorReturnsChunk(hosts.planning, object, asked, context));
        throw error;
      }
    }
  }
  await refuseHeldFromOutside(hosts, members, set, objects, context);
  if (lines.size > 0) set.ownLines = { rows: lines, for: line };
}

/**
 * The record's own lines among the captured rows: object name → ids. A fixpoint,
 * because the capture does not promise a master before its details.
 */
function linesOf(
  hosts: OwnDeleteSetJudgeHosts,
  root: Member,
  rows: ReadonlyArray<{ object: string; id: string; values: Record<string, unknown> }>,
): Map<string, Set<string>> {
  const lines = new Map<string, Set<string>>();
  const isOwn = (object: string, id: unknown): boolean =>
    (object === root.object && String(id) === String(root.id)) || cascadeSetHas(lines, object, id);
  // Each candidate with the objects its access master may be, read once per object.
  const masterFieldOf = new Map<string, { field: string; schema: ServiceObject; def: unknown } | undefined>();
  const masterField = (object: string) => {
    if (!masterFieldOf.has(object)) {
      const schema = hosts.planning._registry.getObject(object) as (ServiceObject & { security?: { sharingModel?: unknown } }) | undefined;
      const derives = schema !== undefined && (schema.sharingModel ?? schema.security?.sharingModel) === 'controlled_by_parent';
      const master = derives ? controlledByParentMasterOf(schema.fields) : undefined;
      masterFieldOf.set(object, master && schema
        ? { field: master.field, schema, def: (schema.fields as Record<string, unknown>)[master.field] }
        : undefined);
    }
    return masterFieldOf.get(object);
  };
  let pending = rows.filter((row) => !isOwn(row.object, row.id) && masterField(row.object) !== undefined);
  for (let grew = true; grew && pending.length > 0;) {
    grew = false;
    const left: typeof pending = [];
    for (const row of pending) {
      const master = masterField(row.object)!;
      const masterId = row.values[master.field];
      const ownMaster = masterId != null && [root.object, ...lines.keys()].some((object) =>
        isOwn(object, masterId) &&
        hosts.planning.cascadeRelationBehavior(object, master.schema, master.field, master.def) === 'cascade');
      if (ownMaster) grew = cascadeSetAdd(lines, row.object, row.id) || grew;
      else left.push(row);
    }
    pending = left;
  }
  return lines;
}

/** Every member of the set, the root first, in the order the collection reached them, each id as its row carried it. */
function membersOf(set: CascadeDeleteSet, root: Member): Member[] {
  const members: Member[] = [root];
  const seen = new Set<string>([cascadeMemberKey(root.object, root.id)]);
  for (const from of members) {
    for (const next of set.cascadeEdges.get(cascadeMemberKey(from.object, from.id)) ?? []) {
      const key = cascadeMemberKey(next.object, next.id);
      if (seen.has(key)) continue;
      seen.add(key);
      members.push(next);
    }
  }
  return members;
}

/**
 * May the caller delete these rows of `object`? One question for the chunk
 * where the walk will issue one delete for it, and one per row where it will
 * go by id, or where the chunk's answer leaves a row out: a predicate skips a
 * row the caller may not delete, and by id it is refused, with its own refusal.
 */
async function judgeRows(
  hosts: OwnDeleteSetJudgeHosts,
  object: string,
  ids: ReadonlyArray<string | number>,
  context: ExecutionContext | undefined,
  line: OwnDeleteLine | undefined,
): Promise<void> {
  const { planning, door } = hosts;
  const driver = planning.getDriver(object);
  door.assertWriteAllowed(object, 'delete');
  door.enforceTransactionOrigin(object, driver, 'delete', context?.transaction);
  const batchable = typeof driver.deleteMany === 'function' && !isExternalDriverFloor(driver) && object !== ORGANIZATION_OBJECT;
  if (batchable && await readDoorReturnsChunk(planning, object, ids, context)) {
    const where = { id: { $in: [...ids] } };
    const judged = await runDeleteGates(hosts, {
      object, operation: 'delete', options: { where, multi: true, context }, context,
      ast: { object, where } as QueryAST, cascadeDelete: line ? { line } : {},
    });
    // The predicate as `delete()` takes it over from the gates.
    collectComposableReadableIds(object, 'delete', judged.ast?.where, 'where');
    passFixedReadLeaves(securityResolversHost.of(hosts.chain.facade), object, 'delete', judged.ast?.where, judged.context);
    const found = await driver.find(object, { ...judged.ast!, object, fields: ['id'] } as QueryAST, driverOptionsOf(planning, judged));
    const returned = new Set((found ?? []).map((row) => String(row?.id)));
    if (ids.every((id) => returned.has(String(id)))) return;
  }
  for (const id of ids) {
    const judged = await runDeleteGates(hosts, {
      object, operation: 'delete', options: { where: { id }, context }, context, cascadeDelete: line ? { line } : {},
    });
    const row = await driver.findOne(object, { object, where: { id }, limit: 1 } as QueryAST, driverOptionsOf(planning, judged));
    if (!row) throw recordNotFoundError(object, id, judged.context);
  }
}

/** The driver options the delete itself reads its rows with, the gates' tenant verdict included. */
function driverOptionsOf(planning: OwnDeleteSetJudgeHosts['planning'], judged: OperationContext) {
  return planning.buildDriverOptions(judged.object, judged.context, undefined, {
    recordedVerdict: judged.tenantLayer0Verdict, tenantScopeCheck: judged.driverTenantScopeCheck,
  });
}

/**
 * Run the middlewares that judge a delete (`judgesDelete`) over `operation`, in
 * the order the chain runs them, ending where the engine would delete. One
 * that refuses throws; the operation comes back as they left it, its predicate
 * narrowed to the rows they admit.
 */
async function runDeleteGates(hosts: OwnDeleteSetJudgeHosts, operation: OperationContext): Promise<OperationContext> {
  const { facade, middlewares } = hosts.chain;
  const gates = middlewares.filter((m) =>
    m.judgesDelete === true && (!m.object || m.object === '*' || m.object === operation.object));
  operation.context = await withOperationTimezone(facade, operation);
  let index = 0;
  const next = async (): Promise<void> => {
    const gate = gates[index++];
    if (gate) await gate.fn(operation, next);
  };
  await next();
  return operation;
}

/**
 * Refuse the delete when a row it leaves standing would stop it: a `restrict`,
 * a required single lookup (which cannot be cleared), or a required
 * multi-value lookup that names nothing but rows of the set. The refusal is
 * the walk's own (`deleteRestrictedError`).
 */
async function refuseHeldFromOutside(
  hosts: OwnDeleteSetJudgeHosts,
  members: readonly Member[],
  set: CascadeDeleteSet,
  objects: ServiceObject[],
  context: ExecutionContext | undefined,
): Promise<void> {
  const { planning } = hosts;
  const byObject = new Map<string, Array<string | number>>();
  for (const { object, id } of members) {
    const ids = byObject.get(object);
    if (ids) ids.push(id); else byObject.set(object, [id]);
  }
  for (const [object, ids] of byObject) {
    for (const child of objects) {
      const childName = (child as { name?: string } | undefined)?.name;
      const fields = (child as { fields?: Record<string, any> } | undefined)?.fields;
      if (!childName || !fields) continue;
      for (const [fieldName, fdef] of Object.entries(fields)) {
        const behavior = planning.cascadeRelationBehavior(object, child, fieldName, fdef);
        const requiredClear = behavior === 'set_null' && fdef.required === true;
        if (behavior !== 'restrict' && !requiredClear) continue;
        if (planning.isTenantColumnSetNull(object, child, fieldName, behavior)) continue;
        const multiValued = declaredMultiValued(fdef);
        for (const id of ids) planning.fileReferenceCheckElevation(set, object, id, childName, fieldName, context);
        const referencing = await planning.probeReferencingRowsOfSet(childName, fieldName, fdef, ids, context);
        for (const id of ids) {
          const rows = referencing.get(String(id)) ?? [];
          let dependents = rows.filter((row) => !cascadeSetHas(set.members, childName, row?.id));
          if (requiredClear && multiValued) {
            dependents = dependents.filter((row) =>
              ObjectQL.remainderAfterMemberRemoval(row?.[fieldName], id, set.members.get(object)).length === 0);
          }
          if (dependents.length === 0) continue;
          throw await planning.deleteRestrictedError({
            object, id, child, childName, fieldName, fdef, dependents,
            probeWhere: planning.referenceProbeFilter(fieldName, fdef, id),
            probedIds: rows.map((row: any) => String(row?.id)),
            multiValued, objects, context,
          });
        }
      }
    }
  }
}
