// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48183] `sharing.controlledByParent.withinRecordCompany`: a detail that
 * follows a record shared between companies, held to its own company.
 *
 * ## The rule
 *
 * A row of such an object is read when its master is readable AND one of these
 * holds: its company is one the reader's posts reach, or the reader owns it.
 * This module answers the second half, as a condition on the row, or `null`
 * where there is none to add:
 *
 *  - the object does not declare the key;
 *  - the organization has fewer than two companies;
 *  - the reader holds View All or Modify All on the object, or the record depth
 *    `org` on it. Any other depth decides nothing on a detail, as before.
 *
 * ## Which posts count
 *
 * Those whose permission sets give the read of THIS object, each for the
 * companies it covers (ADR-0117 D6: a right counts for the companies of the
 * post that brings it). A right held without a unit counts at every unit the
 * person belongs to. What a post reaches, the group's own mark and the records
 * of no company included, is `CompanyDepth.reachOf`'s answer, the one the
 * `company` depth goes by.
 *
 * ## On behalf of a person
 *
 * The half of the acting principal gets no condition: every door ANDs it with
 * the person's own half, which carries the person's.
 *
 * ## Failure
 *
 * Posts, units or companies that cannot be read leave the owner's half alone.
 * ⛔ "Could not be read" is never "fewer than two companies".
 *
 * ⛔ Every door asks here. None decides again who is held to a company.
 */

import { askedByAWrite, companyReachFilter } from '@objectstack/core';
import type { PermissionSet } from '@objectstack/spec/security';
import type { RecordDepthHost } from './record-depth.js';
import { postsGivingRead } from './record-depth.js';
import { RLS_DENY_FILTER } from './rls-compiler.js';
import type { SecurityPlugin } from './security-plugin.js';
import { readUnlessRefused } from './security-plugin.js';

/** The `SecurityPlugin` members the functions below read. */
export interface DetailCompanyHost extends RecordDepthHost {
  getObjectSecurityMeta: SecurityPlugin['getObjectSecurityMeta'];
  readRowById: SecurityPlugin['readRowById'];
  resolveCbpRelation: SecurityPlugin['resolveCbpRelation'];
}

/** The condition a row of `object` has to meet beside "its master is readable", or `null` where there is none. */
export async function detailCompanyPart(
  this: Omit<DetailCompanyHost, 'readRowById'>,
  object: string,
  context: any,
  permissionSets: PermissionSet[],
): Promise<Record<string, unknown> | null> {
  const relation = this.resolveCbpRelation(object);
  if (!relation?.withinRecordCompany || !context?.userId || context.onBehalfOf?.userId) return null;
  if (this.permissionEvaluator.hasSuperuserReadBypass(object, permissionSets)) return null;
  const own = relation.ownerColumn ? { owner_id: context.userId } : undefined;
  const { isPrivate } = await this.getObjectSecurityMeta(object);
  const held = await postsGivingRead(this, object, context, permissionSets, { isPrivate });
  if (held === null) return own ?? { ...RLS_DENY_FILTER };
  if (held.posts.some(({ depth }) => depth === 'org')) return null;
  const reach = await this.companyDepth.reachOf({ object, context, ...held });
  if (reach === 'every') return null;
  const company = reach === undefined ? undefined : companyReachFilter(reach);
  if (company === undefined) return own ?? { ...RLS_DENY_FILTER };
  return own === undefined ? company : { $or: [company, own] };
}

type DetailChainHost = Pick<DetailCompanyHost, 'resolveCbpRelation'> & {
  declaresControlledByParent: SecurityPlugin['declaresControlledByParent'];
  detailCompanyPart: SecurityPlugin['detailCompanyPart'];
};

/**
 * Is this principal held to a company on `object`, or on a master above it? The
 * masters above count because a detail of a detail is read through them: their
 * company keeps its row back too.
 */
export async function heldToADetailCompany(
  this: DetailChainHost,
  object: string,
  context: any,
  permissionSets: PermissionSet[],
): Promise<boolean> {
  const walked = new Set<string>();
  for (let at: string | undefined = object; at !== undefined && !walked.has(at) && this.declaresControlledByParent(at);) {
    walked.add(at);
    if ((await this.detailCompanyPart(at, context, permissionSets)) !== null) return true;
    at = this.resolveCbpRelation(at)?.master;
  }
  return false;
}

/**
 * Is this principal held to a company there ({@link heldToADetailCompany}), and
 * does their own read not return the row? Asked for a write, so a read given for
 * reading alone does not count. A row that does not exist is answered as one
 * they cannot read, by its own id, never by the id of the master that keeps it.
 */
export async function detailWithheldFromWriter(
  this: DetailChainHost & Pick<DetailCompanyHost, 'readRowById'>,
  object: string,
  id: unknown,
  context: any,
  permissionSets: PermissionSet[],
): Promise<boolean> {
  if (!(await heldToADetailCompany.call(this, object, context, permissionSets))) return false;
  const read = await askedByAWrite(() => readUnlessRefused(() => this.readRowById(object, id, context)));
  return read.refused || read.value == null;
}
