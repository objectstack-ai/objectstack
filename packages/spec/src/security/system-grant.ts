// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { ORGANIZATION_ADMIN_GRANTS } from '../identity/eval-user.zod';

/**
 * A direct permission-set grant (`sys_user_permission_set` row) that Setup
 * treats as the platform's, as opposed to one an administrator gave a person
 * by hand.
 *
 * Setup lists a person's directly given sets as "personal exceptions"
 * (objectstack#41281) and counts them; a grant read as the platform's is not an
 * exception, is never counted as one, and offers no control. The rule reads
 * facts the row already carries, with no schema change:
 *
 *  - `granted_by` is `null` (or blank). ADR-0118 D1 has the system store `null`
 *    there, and since 18.0.0 the delegated-admin gate stamps the writer on every
 *    non-system insert, so a row written on this tree with no granter is the
 *    system's (the platform-admin bootstrap, seed data, the organization-admin
 *    reconcile run with no attributed user). The converse is NOT the ADR's: a
 *    row an administrator wrote by hand before 18.0.0 could also be stored with
 *    no granter, and stored rows were not rewritten. Such a row reads as the
 *    platform's too, by ruling 7739654351 on objectstack#41281: pre-18.0 rows
 *    are knowingly out of scope.
 *  - The row names an organization-admin set ({@link ORGANIZATION_ADMIN_GRANTS})
 *    AND its `reason` starts with {@link AUTO_ORG_ADMIN_GRANT_REASON_PREFIX}.
 *    The organization-admin reconcile stamps that marker and may put the person
 *    whose membership change triggered it into `granted_by`, so the first fact
 *    alone would miss its rows. `reason` is free text anyone with the edit
 *    grant can write, so the marker is read only on the sets the reconcile
 *    itself grants and revokes; on any other set it is just text.
 *
 * One rule for every reader: the served exception count
 * (`describePermissionSetReach`) and the Setup usage tab both ask this.
 */

/**
 * The machine marker the organization-admin reconcile writes at the start of
 * the `reason` of every row it grants (`autoOrgAdminGrantReason`).
 */
export const AUTO_ORG_ADMIN_GRANT_REASON_PREFIX = 'auto-org-admin-grant';

/** Did the platform write, and does it maintain, this stored direct grant? */
export function isSystemPermissionSetGrant(
  row: { granted_by?: unknown; reason?: unknown; permission_set?: unknown } | null | undefined,
): boolean {
  if (!row || typeof row !== 'object') return false;
  const grantedBy = row.granted_by;
  if (grantedBy === null || grantedBy === undefined || (typeof grantedBy === 'string' && grantedBy.trim() === '')) return true;
  return (
    typeof row.permission_set === 'string' &&
    ORGANIZATION_ADMIN_GRANTS.includes(row.permission_set) &&
    typeof row.reason === 'string' &&
    row.reason.startsWith(AUTO_ORG_ADMIN_GRANT_REASON_PREFIX)
  );
}
