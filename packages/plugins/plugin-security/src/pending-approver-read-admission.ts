// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { AsyncLocalStorage } from 'node:async_hooks';
import { isReadableIds } from '@objectstack/spec/data';
import type { PermissionSet } from '@objectstack/spec/security';
import type { SecurityPlugin } from './security-plugin.js';
import { RLS_DENY_FILTER } from './rls-compiler.js';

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
 *
 * ## [#44501] A record read through its master
 *
 * A `controlled_by_parent` object's rows are read through their master
 * (ADR-0055), and plugin-sharing imposes nothing of its own on such an object,
 * so the disjunct it ORs in for a `private` object never reached one: the
 * vouched record stayed hidden from an approver who cannot read its master,
 * with a grant on the object and without one. {@link controlledByParentReadFilter}
 * is the parent-derived scope with that disjunct:
 * `(<the parent-derived scope>) OR id IN <the vouched ids>`, whatever the
 * caller's grants. It replaces that one layer and no other, so the tenant wall
 * and the object's own row-level security still bound the record, and where no
 * set grants the object the scope above still confines the read to the vouched
 * ids. The master itself is never opened: nothing here scopes a read of it.
 *
 * ⛔ READ only. The master-detail write gate asks the read door about other
 * rows than the one a write addresses by id: masters
 * (`sharing.controlledByParent.writeRequiresMasterRead` and `ownerMayEdit`
 * admit a write on READ of the master), and the rows a predicate write
 * selects, which are then the rows it is narrowed to. The gate runs under
 * {@link askedByAWrite}, where the disjunct stands down, so no write is
 * admitted, widened or refused because a step waits on the caller.
 *
 * ## [#44501 · ruling 8067048813] The details directly under that record
 *
 * A record under review is read with what it is made of, whatever its own
 * sharing model: the same approver reads the `controlled_by_parent` details
 * that name it as their master, where no set of theirs grants the detail
 * object. {@link pendingApproverUngrantedRead} is that question, and what every
 * door asks for a read no set grants. The scope is
 * `<master field> IN <the vouched master ids>`, ANDed like the one above, so
 * the parent-derived scope still applies: the master's own row rules, the
 * tenant wall and the detail's own row-level security bound the details too.
 *
 * Every condition above is this one's: it is the same question, asked of the
 * master. And two of its own:
 *
 * - ONE level. A detail read this way opens nothing under itself, to a caller
 *   whose sets do grant the object below it either ({@link controlledByParentReadFilter}
 *   leaves such a detail out of the masters it derives from);
 * - not under {@link askedByAWrite}: "may the caller read this master" is a
 *   write gate's question, and it is answered as if no step waited.
 *
 * A yes to either read is a yes for particular records. `canReadObject` asked
 * `byGrant`, by a caller that applies no row scope, is answered without them.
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
  /** The object under review, where the scope reaches the records directly under one of its records. */
  detailOf?: string;
}

/**
 * The pending approver's read admission of the vouched records themselves, or null when it admits nothing. Asked
 * for an operation the caller's sets do NOT grant and, since #44501, by
 * {@link controlledByParentReadFilter} whatever they grant; every condition is
 * in the module header.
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

/** Set while the master-detail write gate asks the read door which rows a write may act on or under. */
const ASKED_BY_A_WRITE = new AsyncLocalStorage<true>();

/** Ask the read door on a write's behalf: the pending approver's disjunct stands down for `question`. */
export function askedByAWrite<T>(question: () => Promise<T>): Promise<T> {
  return ASKED_BY_A_WRITE.run(true, question);
}

/** The `SecurityPlugin` members {@link controlledByParentReadFilter} reads; the shape `ReadFilterHost` has. */
export interface ControlledByParentReadHost {
  readonly permissionEvaluator: SecurityPlugin['permissionEvaluator'];
  canReadObject: SecurityPlugin['canReadObject'];
  computeControlledByParentFilter: SecurityPlugin['computeControlledByParentFilter'];
  getReadFilter: SecurityPlugin['getReadFilter'];
  getObjectSecurityMeta: SecurityPlugin['getObjectSecurityMeta'];
  declaresControlledByParent: SecurityPlugin['declaresControlledByParent'];
  pendingApproverReadAdmission: SecurityPlugin['pendingApproverReadAdmission'];
  resolveCbpRelation: SecurityPlugin['resolveCbpRelation'];
}

/** The `SecurityPlugin` members {@link pendingApproverUngrantedRead} reads. */
export type PendingApproverUngrantedReadHost =
  Pick<ControlledByParentReadHost, 'declaresControlledByParent' | 'pendingApproverReadAdmission' | 'resolveCbpRelation'>;

/** The body of `SecurityPlugin#pendingApproverUngrantedRead`; the method's docblock there is its contract. */
export async function pendingApproverUngrantedRead(
  this: PendingApproverUngrantedReadHost,
  object: string,
  operation: string,
  context: any,
  delegatorSets: PermissionSet[] | null,
): Promise<PendingApproverReadAdmission | null> {
  const records = await this.pendingApproverReadAdmission(object, operation, context, delegatorSets);
  const details = await detailsUnderReview(this, object, operation, context, delegatorSets);
  if (records === null || details === null) return records ?? details;
  return {
    scope: { $or: [records.scope, details.scope] },
    requestIds: [...new Set([...records.requestIds, ...details.requestIds])],
    detailOf: details.detailOf,
  };
}

/** The records of `object` directly under a record some pending step waits on the caller for, or null. */
async function detailsUnderReview(
  host: PendingApproverUngrantedReadHost,
  object: string,
  operation: string,
  context: any,
  delegatorSets: PermissionSet[] | null,
): Promise<PendingApproverReadAdmission | null> {
  if (ASKED_BY_A_WRITE.getStore() === true) return null;
  if (!host.declaresControlledByParent(object)) return null;
  const relation = host.resolveCbpRelation(object);
  if (!relation) return null;
  const masters = await host.pendingApproverReadAdmission(relation.master, operation, context, delegatorSets);
  if (masters === null) return null;
  return { scope: { [relation.fk]: masters.scope.id }, requestIds: masters.requestIds, detailOf: relation.master };
}

/**
 * One level: `derived` for a caller who reads the master only as a detail of
 * the record under review ({@link pendingApproverUngrantedRead}, no set
 * granting it) is confined to the masters some step waits on them for
 * themselves, which is what it was before that read was admitted. Any other
 * caller gets `derived` unchanged. A row under no master is not read through
 * one, so an optional master's second arm stands.
 */
async function withoutMastersReadAsDetails(
  host: ControlledByParentReadHost,
  object: string,
  operation: string,
  context: any,
  permissionSets: PermissionSet[],
  delegatorSets: PermissionSet[] | null,
  derived: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const relation = host.resolveCbpRelation(object);
  if (!relation || (await detailsUnderReview(host, relation.master, operation, context, delegatorSets)) === null) return derived;
  const { isPrivate } = await host.getObjectSecurityMeta(relation.master);
  if (host.permissionEvaluator.checkObjectPermission('find', relation.master, permissionSets, { isPrivate })) return derived;
  const vouched = await host.pendingApproverReadAdmission(relation.master, operation, context, delegatorSets);
  const own = { [relation.fk]: vouched?.scope.id ?? { $in: [] } };
  return { $and: [derived, relation.optional ? { $or: [own, { [relation.fk]: null }] } : own] };
}

/** The body of `SecurityPlugin#controlledByParentReadFilter`; the method's docblock there is its contract. */
export async function controlledByParentReadFilter(
  this: ControlledByParentReadHost,
  object: string,
  operation: string,
  context: any,
  permissionSets: PermissionSet[],
  delegatorSets: PermissionSet[] | null,
): Promise<Record<string, unknown> | null> {
  const derived = this.computeControlledByParentFilter(object, operation, context, permissionSets);
  // Not derived from a master, or a derivation refused whole (no resolvable
  // master, a cycle, a chain past the bound): the declared shape is the defect
  // and it stays denied, the vouched record too.
  if (derived === null || derived === RLS_DENY_FILTER || isRefusedChain(derived)) return derived;
  if (ASKED_BY_A_WRITE.getStore() === true) return derived;
  const parentRule = await withoutMastersReadAsDetails(this, object, operation, context, permissionSets, delegatorSets, derived);
  const admission = await this.pendingApproverReadAdmission(object, operation, context, delegatorSets);
  if (admission === null) return parentRule;
  if (await everyMasterIsOpen(this, object, context, permissionSets)) return parentRule;
  return { $or: [parentRule, admission.scope] };
}

/** `{ fk: { $in: [] } }`, what the derivation answers for a cycle or a chain past the depth bound. */
function isRefusedChain(derived: Record<string, unknown>): boolean {
  return Object.values(derived).some((v) => {
    const list = (v as { $in?: unknown } | null)?.$in;
    return Array.isArray(list) && list.length === 0;
  });
}

/**
 * [#33696 · ruling record 6893666857] Does the caller read every row of the
 * detail already: View All on it, and no restriction on its required master at
 * any hop? The engine drops the master's leaf for that reader (so they also
 * read a row whose master is missing), and only in an AND position: under the
 * `$or` above it would stay, and being on a slate would cost the reader those
 * rows. There is nothing to open for them, so the scope is left as derived.
 * Asked only of a caller some pending step waits on. The recursion ends: the
 * derivation already refused a cycle and a chain past the bound.
 */
async function everyMasterIsOpen(
  host: ControlledByParentReadHost,
  object: string,
  context: any,
  permissionSets: PermissionSet[],
): Promise<boolean> {
  if (!host.permissionEvaluator.hasSuperuserReadBypass(object, permissionSets)) return false;
  const relation = host.resolveCbpRelation(object);
  if (!relation || relation.optional) return false;
  if (!(await host.canReadObject(relation.master, context))) return false;
  const scope = await host.getReadFilter(relation.master, context);
  if (scope === undefined) return true;
  // A master that is itself a detail answers its own leaf; it is open when
  // that leaf is all it answers and its own masters are open.
  const parts = Object.values(scope);
  return parts.length === 1
    && isReadableIds((parts[0] as { $in?: unknown } | null)?.$in)
    && everyMasterIsOpen(host, relation.master, context, permissionSets);
}
