// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { PermissionSet } from '@objectstack/spec/security';

/**
 * [#39485 · ruling 7402324742, option A of analysis 7399361545; ruling
 * 6429330267, letter A] The pending approver's read of the one record a
 * request is about, admitted beside the object grant.
 *
 * The approvals service vouches for the records of an object the caller may
 * READ because a pending approval step waits on them
 * (`ApprovalService.pendingApproverReadGrants`: each resolved person on the
 * current step's slate, delegation and reassignment targets included, and the
 * override holder; never an agent on someone's behalf, never across
 * organizations; only while the step is pending). plugin-sharing ORs those ids
 * into its read filter, which reaches an approver whose sets already grant the
 * object. This is the other half: an approver whose sets do NOT grant the
 * object is admitted to read it, confined to `id IN <the vouched ids>`.
 *
 * One judgment, asked by every door that must say what the read door does:
 * the authz middleware (step 2 admits, step 3 ANDs the scope into the read),
 * `canReadObject`, `getReadFilter` and `security/explain`. The shape of the
 * ADR-0090 D12 delegated business-unit read (`delegatedUnitReadAdmission`),
 * the one other admission beside the grant.
 *
 * Non-null only when every condition holds:
 *
 * - a read: `find`, `findOne`, `count` or `aggregate`. No write, so the
 *   approver's edit is refused at the grant as before. No export: the export
 *   door asks `canExport`, which reads the object grant alone and is untouched;
 * - a person acting for themselves: a user id and no on-behalf-of delegator
 *   (ADR-0090 D10: an agent's read is never widened by its delegator's
 *   grants, and the service grants it nothing either). A system context never
 *   asks: every caller has already answered it by its own total bypass (the
 *   middleware's first step, `canReadObject` arm 1, `getReadFilter`'s first
 *   line), so this reads no elevation flag of its own;
 * - the approvals service is composed and vouches for at least one record of
 *   this object for this caller.
 *
 * ⛔ The answer is a SCOPE, never a yes: every door ANDs `id IN <vouched ids>`
 * with what it already composes. It never falls through to the object's
 * ordinary sharing answer, which on a `public_read` object would be every row.
 * A read that throws admits nothing (fail closed).
 */

/** The operations that read; the middleware dispatches no other read verb. */
export const PENDING_APPROVER_READ_OPERATIONS: ReadonlySet<string> = new Set(['find', 'findOne', 'count', 'aggregate']);

/** The kernel service that vouches for the records. */
export const PENDING_APPROVER_READ_SERVICE = 'approvals';

/**
 * The one member of the `approvals` service this reads. Structural, as
 * plugin-sharing's `SharingApprovalReadProbe` is: plugin-security does not
 * depend on `@objectstack/plugin-approvals`, and a stack without it admits
 * nothing.
 */
export interface PendingApproverReadProbe {
  pendingApproverReadGrants?(object: string, context: any): Promise<ReadonlyMap<string, readonly string[]>>;
}

/** What the admission answers: the scope the read is confined to, and the requests that vouch for it. */
export interface PendingApproverReadAdmission {
  /** `{ id: { $in: <the vouched record ids> } }`, ANDed into the read. */
  scope: Record<string, unknown>;
  /** The pending request ids that vouch for those records, in the order read, each once. */
  requestIds: readonly string[];
}

/**
 * The pending approver's read admission for an operation the caller's sets do
 * NOT grant, or null when it admits nothing. Asked only after the grant
 * refused; every condition is in the module header.
 */
export async function pendingApproverReadAdmission(
  resolveService: ((name: string) => unknown) | null | undefined,
  object: string | undefined,
  operation: string | undefined,
  context: any,
  delegatorSets: PermissionSet[] | null | undefined,
): Promise<PendingApproverReadAdmission | null> {
  if (!resolveService || delegatorSets) return null;
  if (!object || !PENDING_APPROVER_READ_OPERATIONS.has(String(operation))) return null;
  if (!context || context.onBehalfOf?.userId) return null;
  if (context.userId == null || String(context.userId) === '') return null;
  let grants: ReadonlyMap<string, readonly string[]> | null | undefined;
  try {
    const probe = resolveService(PENDING_APPROVER_READ_SERVICE) as PendingApproverReadProbe | null | undefined;
    if (!probe || typeof probe.pendingApproverReadGrants !== 'function') return null;
    grants = await probe.pendingApproverReadGrants(object, context);
  } catch {
    return null;
  }
  if (!grants || typeof grants.keys !== 'function' || grants.size === 0) return null;
  const ids = [...grants.keys()].map(String).filter(Boolean);
  if (ids.length === 0) return null;
  const requestIds = [...new Set([...grants.values()].flat().map(String))];
  return { scope: { id: { $in: ids } }, requestIds };
}
