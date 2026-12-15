// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A direct permission-set grant (`sys_user_permission_set` row) that the
 * platform wrote and maintains, as opposed to one an administrator gave a
 * person by hand.
 *
 * Setup lists a person's directly given sets as "personal exceptions"
 * (objectstack#41281) and counts them; a grant the platform maintains is not an
 * exception and is never counted as one. The rule reads two facts the row
 * already carries, with no schema change:
 *
 *  - `granted_by` is `null`. ADR-0118 D1 admits exactly two values there: the
 *    id of the person who wrote the row (stamped by the delegated-admin gate on
 *    every non-system insert, whatever the payload carried), or `null` for "the
 *    system did this" (the platform-admin bootstrap, seed data, the
 *    organization-admin reconcile run with no attributed user).
 *  - `reason` starts with {@link AUTO_ORG_ADMIN_GRANT_REASON_PREFIX}. The
 *    organization-admin reconcile stamps that marker into `reason` and may put
 *    the person whose membership change triggered it into `granted_by`, so the
 *    first fact alone would miss its rows.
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
export function isSystemPermissionSetGrant(row: { granted_by?: unknown; reason?: unknown } | null | undefined): boolean {
  if (!row || typeof row !== 'object') return false;
  const grantedBy = row.granted_by;
  if (grantedBy === null || grantedBy === undefined || (typeof grantedBy === 'string' && grantedBy.trim() === '')) return true;
  return typeof row.reason === 'string' && row.reason.startsWith(AUTO_ORG_ADMIN_GRANT_REASON_PREFIX);
}
