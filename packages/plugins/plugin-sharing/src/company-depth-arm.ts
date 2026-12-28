// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0117 D6] The `company` depth as record sharing applies it
 * (`RecordDepth.companies`): one arm beside the person's own records, and the
 * same rule for one row, so a bulk write reaches the rows the same writes by id
 * reach. plugin-security says which companies (`company-depth.ts` there).
 *
 *  - A read admits every record of those companies, whoever owns it.
 *  - A write admits those that have an owner. A record without one is for a
 *    queue, a share or Modify All.
 *
 * `'every'` has no arm: `scope` is `org` then, and says all of it.
 */

import { companyReachAdmits, companyReachColumns, companyReachFilter } from '@objectstack/core';
import type { RecordDepth } from '@objectstack/spec/contracts';
import { SystemFieldName } from '@objectstack/spec/system';

const OWNER_FIELD = SystemFieldName.OWNER_ID;

/** The arm `depth` adds to a read or a write scope: none, or one. */
export function companyDepthArms(opClass: 'read' | 'write', { companies }: RecordDepth): Record<string, unknown>[] {
  if (companies === undefined || companies === 'every') return [];
  const reached = companyReachFilter(companies);
  return [opClass === 'read' ? reached : { $and: [{ [OWNER_FIELD]: { $ne: null } }, reached] }];
}

/** The columns {@link companyDepthAdmitsWrite} judges a row by, beside its owner. */
export function companyDepthColumns({ companies }: RecordDepth): string[] {
  return companies === undefined || companies === 'every' ? [] : companyReachColumns(companies);
}

/** Does the `company` depth admit a write of `row`, read with its owner and its company? No row is no admission. */
export function companyDepthAdmitsWrite({ companies }: RecordDepth, row: Record<string, unknown> | undefined): boolean {
  if (companies === undefined || !row || row[OWNER_FIELD] == null) return false;
  return companies === 'every' || companyReachAdmits(companies, row);
}
