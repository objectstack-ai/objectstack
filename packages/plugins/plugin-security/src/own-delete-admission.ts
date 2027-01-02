// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0148 D2] May this by-id delete stand on `allowDeleteOwn`, the grant to
 * delete a record the person OWNS?
 *
 * The object gate of the authorization middleware asks for `allowDelete`, which
 * covers every record of the object. A caller without it, whose sets carry
 * `allowDeleteOwn` for the object, is asked one more question here, about the
 * one record they named: is its stored `owner_id` them? The question comes in
 * two parts, so a delete the key has no say in reads nothing from the store:
 *
 *  1. {@link ownDeleteQuestionOf}, from memory: does the key apply to this
 *     operation at all, and does some principal of it need or hold the key?
 *     The half of it no single delete decides is {@link ownDeleteKeyOf}, which
 *     an explanation of the object asks too.
 *  2. {@link ownDeleteAdmissionFor}: read the stored owner, once, and answer.
 *
 * ## What the key covers
 *
 *  - A `delete` by ONE id. A predicate delete (`multi`, a `where` without a
 *    scalar id) names rows nobody read an owner of, and `purge`, the delete for
 *    good, keeps no recycle-bin entry to restore from; both stay with
 *    `allowDelete` and the recycle-bin grant.
 *  - A delete a person asked for. A child the engine's own cascade deletes is
 *    judged by the child's grant, or by the rule for the record's own lines the
 *    engine carries on the operation (`cascadeDelete.line`): that a caller owns
 *    a cascaded child is not a grant to delete it. [#48183] A line held to its
 *    own company (`withinRecordCompany`) that the caller does not read is not
 *    covered by that rule either: it takes the line's own delete grant.
 *  - A record the recycle bin keeps. The key comes with the way back
 *    (`allowRestoreOwnDeleted`), so a platform object, which the bin does not
 *    take, and a composition that registers no bin stay with `allowDelete`.
 *  - A store that deletes by a condition: the owner is named in the statement
 *    that removes the row. A driver without `deleteMany`, which is every driver
 *    plugin on an external datasource, stays with `allowDelete`.
 *  - A record with an owner of its own. A `controlled_by_parent` detail is
 *    owned by whoever owns its master, and goes with it; an object without an
 *    `owner_id` column, or whose column the store does not hold, has nobody to
 *    compare with.
 *
 * ## Whose record it is
 *
 * The STORED row's owner, read as the platform, in the caller's transaction
 * where there is one; the engine compares it again inside the delete's own unit
 * of work and in the statement that removes the row. The person may not be able to read the column, and an owner the payload or
 * the caller names is not evidence. Not the creator, not a sharing recipient,
 * not the member of a queue that owns the record, and never "nobody": an empty
 * owner matches no one.
 *
 * On a delegated operation (ADR-0090 D10) the agent and the person it acts for
 * are judged apart, and both must be admitted: each by `allowDelete`, or by the
 * key and the ownership of the record.
 *
 * ## What the engine is told
 *
 * The admission is one field of the operation (`ownDeleteAdmission`), which the
 * middleware alone sets. The engine reads it to judge the record's own lines
 * with it before the first row goes, to delete the row only while it still has
 * that owner, and to refuse where the recycle bin would not keep the record or
 * the driver cannot delete by a condition.
 */

import { isOwnerAnchorUnprovable, RECYCLE_BIN_OBJECT } from '@objectstack/spec/data';
import type { PermissionSet } from '@objectstack/spec/security';
import { hasPlatformObjectPrefix, StorageNameMapping } from '@objectstack/spec/system';
import { OWNER_FIELD } from './owner-anchor-stamp.js';
import type { PermissionEvaluator } from './permission-evaluator.js';

/** One principal of the delete: the caller, or the person an agent acts for. */
export interface OwnDeleteSide {
  /** Whose record it has to be. */
  readonly userId: unknown;
  readonly permissionSets: PermissionSet[];
}

/** What {@link ownDeleteKeyOf} reads, all of it in memory. */
export interface OwnDeleteKeyInput {
  readonly object: string;
  /** The registered schema of an object, `undefined` where there is none. */
  readonly schemaOf: (object: string) => unknown;
  /** Can the store of an object delete by a condition ({@link deletesByConditionOf})? */
  readonly deletesByCondition: (object: string) => boolean;
  readonly isPrivate: boolean;
  readonly caller: OwnDeleteSide;
  /** Present on a delegated operation only. */
  readonly delegator?: OwnDeleteSide;
}

/**
 * {@link OwnDeleteKeyInput.deletesByCondition}, read off the driver the engine
 * holds for the object, asked for by the name the engine's own delete routes
 * by: the object's storage name. A `datasourceMapping` rule may match one
 * spelling of a legacy `namespace__name` and not the other.
 *
 * An engine without `getDriverForObject` is not judged here: it refuses such a
 * delete itself, before it removes a row. One that has it and names no driver
 * for the object has no store that deletes by a condition.
 */
export function deletesByConditionOf(ql: unknown): (object: string) => boolean {
  const engine = ql as { getDriverForObject?(object: string): { deleteMany?: unknown } | undefined; getSchema?(object: string): { name?: unknown } | undefined } | undefined;
  return (object) => {
    if (typeof engine?.getDriverForObject !== 'function') return true;
    const registered = typeof engine.getSchema === 'function' ? engine.getSchema(object)?.name : undefined;
    const routed = StorageNameMapping.resolveTableName({ name: typeof registered === 'string' ? registered : object });
    return typeof engine.getDriverForObject(routed)?.deleteMany === 'function';
  };
}

/** What {@link ownDeleteQuestionOf} reads, all of it already resolved by the middleware. */
export interface OwnDeleteQuestionInput extends OwnDeleteKeyInput {
  readonly operation: unknown;
  /** The one id the delete names, or `null` when it names none. */
  readonly id: unknown;
  /** The caller asked for `multi: true`, whatever else it named. */
  readonly multi: boolean;
  /** The engine's own cascade issued this delete. */
  readonly cascadeIssued: boolean;
}

/** Per principal: admitted by `allowDelete`, and holding the key itself. */
interface OwnDeleteStanding {
  readonly side: OwnDeleteSide;
  readonly grant: boolean;
  readonly key: boolean;
}

/** An object whose records the key may admit the delete of, one owned record at a time. */
export interface OwnDeleteKey {
  readonly object: string;
  readonly caller: OwnDeleteStanding;
  readonly delegator?: OwnDeleteStanding;
  /** `allowDelete` does not admit every principal, so the delete stands or falls with the key. */
  readonly onlyBasis: boolean;
}

/** A delete the key may admit, before the record's owner is known. */
export interface OwnDeleteQuestion extends OwnDeleteKey {
  readonly id: string | number | bigint;
}

/** The delete's question, or `null` where the operation is not one the key covers, or {@link ownDeleteKeyOf} is. Memory only. */
export function ownDeleteQuestionOf(
  evaluator: Pick<PermissionEvaluator, 'checkObjectPermission' | 'grantsOwnDelete'>,
  input: OwnDeleteQuestionInput,
): OwnDeleteQuestion | null {
  const { id } = input;
  if (input.operation !== 'delete' || input.multi || input.cascadeIssued) return null;
  if (typeof id !== 'string' && typeof id !== 'number' && typeof id !== 'bigint') return null;
  const key = ownDeleteKeyOf(evaluator, input);
  return key && { ...key, id };
}

/**
 * Has the key a say in a delete of `object` by these principals? `null` where
 * it has none: nobody holds it, some principal has neither the key nor
 * `allowDelete`, whom no owner would admit, or the object is not one it covers.
 */
export function ownDeleteKeyOf(
  evaluator: Pick<PermissionEvaluator, 'checkObjectPermission' | 'grantsOwnDelete'>,
  input: OwnDeleteKeyInput,
): OwnDeleteKey | null {
  const { object, isPrivate } = input;
  const holdsKey = (side: OwnDeleteSide): boolean =>
    isUserId(side.userId) && evaluator.grantsOwnDelete(object, side.permissionSets, { isPrivate });
  const callerKey = holdsKey(input.caller);
  const delegatorKey = input.delegator !== undefined && holdsKey(input.delegator);
  if (!callerKey && !delegatorKey) return null;
  const standingOf = (side: OwnDeleteSide, key: boolean): OwnDeleteStanding => ({
    side,
    grant: evaluator.checkObjectPermission('delete', object, side.permissionSets, { isPrivate }),
    key,
  });
  const caller = standingOf(input.caller, callerKey);
  const delegator = input.delegator ? standingOf(input.delegator, delegatorKey) : undefined;
  const sides = delegator ? [caller, delegator] : [caller];
  if (!sides.every((s) => s.grant || s.key)) return null;
  if (hasPlatformObjectPrefix(object) || !input.schemaOf(RECYCLE_BIN_OBJECT)) return null;
  if (!recordsHaveAnOwner(input.schemaOf(object)) || !input.deletesByCondition(object)) return null;
  return { object, caller, delegator, onlyBasis: !sides.every((s) => s.grant) };
}

/** What the middleware puts on the operation for the engine (`OperationContext.ownDeleteAdmission`). */
export interface OwnDeleteAdmission {
  /** The key admits the caller: they hold it and own the record. */
  readonly caller: boolean;
  /** The key admits the person an agent acts for; `false` on an ordinary operation. */
  readonly delegator: boolean;
  /** The record's owner, as stored when it was judged. */
  readonly ownerId: string;
  /** Without the key the delete is refused: `allowDelete` does not admit every principal. */
  readonly onlyBasis: boolean;
  /** The refusal the object gate gives a caller the key does not help. */
  denied(): Error;
}

/**
 * Read the record's stored owner and answer {@link OwnDeleteQuestion}.
 *
 *  - `admitted`: every principal is admitted. `admission` is `null` when the
 *    key admits none of them (the record is somebody else's and `allowDelete`
 *    admits all), and the delete is then exactly that of an `allowDelete`
 *    holder.
 *  - `notOwner`: some principal has the key alone, and the record is not
 *    theirs, or is not there. The caller of this function words the refusal:
 *    what to say about a record depends on whether the person can read it.
 */
export async function ownDeleteAdmissionFor(
  question: OwnDeleteQuestion,
  readStoredOwner: (id: OwnDeleteQuestion['id']) => Promise<unknown>,
  denied: () => Error,
): Promise<{ outcome: 'admitted'; admission: OwnDeleteAdmission | null } | { outcome: 'notOwner' }> {
  const owner = await readStoredOwner(question.id);
  const owns = (standing: OwnDeleteStanding | undefined): boolean =>
    standing?.key === true && isUserId(owner) && String(owner) === String(standing.side.userId);
  const caller = owns(question.caller);
  const delegator = owns(question.delegator);
  if (!(question.caller.grant || caller)) return { outcome: 'notOwner' };
  if (question.delegator && !(question.delegator.grant || delegator)) return { outcome: 'notOwner' };
  if (!caller && !delegator) return { outcome: 'admitted', admission: null };
  return {
    outcome: 'admitted',
    admission: { caller, delegator, ownerId: String(owner), onlyBasis: question.onlyBasis, denied },
  };
}

/** A principal or an owner that names somebody: an empty one is nobody, and matches nobody. */
function isUserId(value: unknown): value is string | number {
  return (typeof value === 'string' && value !== '') || typeof value === 'number';
}

/**
 * Does a record of the object `schema` describes have an owner of its own? Not
 * a `controlled_by_parent` detail, whose owner is its master's, and not where
 * no stored column holds one.
 */
function recordsHaveAnOwner(schema: unknown): boolean {
  if (schema === null || typeof schema !== 'object') return false;
  const s = schema as { fields?: unknown; sharingModel?: unknown; security?: { sharingModel?: unknown } };
  if ((s.sharingModel ?? s.security?.sharingModel) === 'controlled_by_parent') return false;
  if (s.fields === null || typeof s.fields !== 'object') return false;
  return Object.prototype.hasOwnProperty.call(s.fields, OWNER_FIELD) && !isOwnerAnchorUnprovable(schema);
}
