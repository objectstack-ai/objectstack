// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * May the person a write names as the record's owner read the object?
 *
 * A record handed to a person who may not read its object waits with somebody
 * who is answered 403 when they open it, and nobody is told. So the write-time
 * reference check (`assertReferencesResolve`) refuses such an owner with
 * `reference_owner_cannot_read`, on every object (ruling record 8307355953).
 *
 * ## Which values are judged
 *
 * Only `owner_id`, and only the value the CALLER wrote and the write ADDS:
 *
 *  - a system write is not judged, a flow run with system rights included:
 *    that is the system's own assignment (an assignment rule, an owner derived
 *    from a source record);
 *  - a value a hook put in the place of the caller's is the app's, not the
 *    caller's ({@link namesAnotherOwner});
 *  - the caller naming themselves is not handing the record over: a create that
 *    names no owner stores the same value;
 *  - an owner the record already has stays, also after they lost the right.
 *
 * ## What is asked
 *
 * The right to read the OBJECT, never whether the person sees this one record
 * today: an owner reads their own. The person's grants are resolved as
 * enforcement resolves them (`resolveUserSecurityContext`), in the record's
 * organization while they are a member of it, so a permission set of the
 * company's own counts like any other. The security service then answers its
 * own admission (`canReadObject`), asked `byGrant`: an admission to particular
 * records, such as a pending approver's, is no right to read the object.
 *
 * ## When it cannot be answered
 *
 * As for the ban: a check that cannot run refuses nothing and logs a warning.
 * That covers a host without a security service (nothing restricts reading
 * there, and nothing is logged), and grants that could not be resolved. ⛔ One
 * failure is not told apart: `canReadObject` itself answers "no" when it fails
 * inside (it is fail-closed by contract, and logs the error), so the owner is
 * refused then. The caller's own write is admitted by the same permission
 * sets just before, so a fault there mostly refuses the write first.
 */

import { ownerReadScope, resolveUserSecurityContext } from '@objectstack/core';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { SystemFieldName } from '@objectstack/spec/system';
import { SecurityResolversFacet } from './engine-security-resolvers.js';
import type { ObjectQL } from './engine.js';

/** `true` or `false` as the person may read the object or not; `null` when that could not be answered. */
export type OwnerReadsObject = (object: string, userId: string, organizationId: string | undefined) => Promise<boolean | null>;

/**
 * How long an answer is kept inside one scope. An import can run for minutes,
 * and a right granted meanwhile should count for its later rows.
 */
const ANSWER_KEPT_MS = 30_000;

type Answers = Map<string, { at: number; answer: Promise<boolean | null> }>;
const answersOf = new WeakMap<object, Answers>();

/** The text of one question, for a map of answers. */
export const ownerQuestionKey = (object: string, userId: string, organizationId: string | undefined): string =>
  JSON.stringify([object, userId, organizationId ?? null]);

/** {@link OwnerReadsObject}, asked once per person, object and organization inside a scope (`ownerReadScope`). */
export async function ownerReadsObject(
  engine: ObjectQL,
  logger: ObjectQL['logger'],
  object: string,
  userId: string,
  organizationId: string | undefined,
): Promise<boolean | null> {
  const scope = ownerReadScope();
  if (!scope) return ask(engine, logger, object, userId, organizationId);
  let answers = answersOf.get(scope);
  if (!answers) answersOf.set(scope, answers = new Map());
  const key = ownerQuestionKey(object, userId, organizationId);
  const kept = answers.get(key);
  if (kept && Date.now() - kept.at < ANSWER_KEPT_MS) return kept.answer;
  const answer = ask(engine, logger, object, userId, organizationId);
  answers.set(key, { at: Date.now(), answer });
  // What could not be answered is asked again for the next record.
  if (await answer === null) answers.delete(key);
  return answer;
}

async function ask(
  engine: ObjectQL,
  logger: ObjectQL['logger'],
  object: string,
  userId: string,
  organizationId: string | undefined,
): Promise<boolean | null> {
  const security = SecurityResolversFacet.resolveReadableIdsSecurity.call({ facade: engine });
  if (security.kind === 'absent') return null;
  try {
    if (security.kind !== 'usable') throw new Error(security.why);
    if (typeof security.svc.canReadObject !== 'function') throw new Error('the "security" service exposes no canReadObject()');
    const person = await resolveUserSecurityContext(engine, userId, {
      ...(organizationId ? { tenantId: organizationId } : {}), vetMembership: true,
    });
    return (await security.svc.canReadObject(object, person as ExecutionContext, { byGrant: true })) === true;
  } catch (err) {
    logger?.warn?.('whether the new owner may read the object could not be checked; the owner was not refused', {
      object, error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

/**
 * Whether `value`, the owner on the row, is a person the caller handed the
 * record to: the value the caller sent, and not the caller. See the module header.
 */
export function namesAnotherOwner(
  name: string, value: unknown, supplied: Record<string, unknown> | null | undefined, context: { isSystem?: unknown; userId?: unknown } | null | undefined,
): boolean {
  if (name !== SystemFieldName.OWNER_ID || context?.isSystem) return false;
  return String(value) === String(supplied?.[name]) && String(value) !== String(context?.userId ?? '');
}

/** The organizations the person is asked in: those of the rows, else the caller's. */
export function organizationsOfOwnedRows(
  rows: ReadonlyArray<Record<string, unknown>>, context: { tenantId?: unknown } | null | undefined,
): Array<string | undefined> {
  const own = (row: Record<string, unknown> | undefined) => {
    const organization = row?.[SystemFieldName.ORGANIZATION_ID] || context?.tenantId;
    return organization ? String(organization) : undefined;
  };
  return [...new Set(rows.length > 0 ? rows.map(own) : [own(undefined)])];
}
