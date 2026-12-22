// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The evaluation context of a user who is NOT the caller, resolved from the
 * user id alone through the resolver every inbound request resolves through
 * (`resolveUserAuthzGrants`), so its positions, permission sets, organization
 * reach and posture are the ones enforcement would resolve for that user.
 *
 * Read by the permission explainer (`plugin-security`'s
 * `buildContextForUser`, which adds its explain-only annotations), by the
 * organization wall an app-authored elevation meets (its delegator), and by
 * both mounts of the public share-link routes, which cap a link's answer to
 * what the link's owner may read when the link is redeemed.
 */

import { resolveUserAuthzGrants, vetOrganizationClaim, type UserAuthzGrants } from './resolve-authz-context.js';

/**
 * The evaluation context the resolver's envelope describes for `userId`. It
 * carries no `tenantId` of its own: a caller that resolved the grants in an
 * organization sets it (as {@link resolveUserSecurityContext} does).
 */
export function contextOfUserGrants(userId: string, grants: UserAuthzGrants): Record<string, any> {
  return {
    userId,
    positions: grants.positions,
    permissions: grants.permissions,
    // [ADR-0150 D3] Resolved through the same addresses enforcement reads.
    ...(grants.permissionSetAddresses ? { permissionSetAddresses: grants.permissionSetAddresses } : {}),
    directPermissions: grants.directPermissions,
    systemPermissions: grants.systemPermissions,
    org_user_ids: grants.org_user_ids,
    accessible_org_ids: grants.accessible_org_ids,
    // [ADR-0105 D4] …and what the user holds in each of them, as enforcement reads it.
    ...(grants.organization_grants ? { organization_grants: grants.organization_grants } : {}),
    ...(grants.tabPermissions ? { tabPermissions: grants.tabPermissions } : {}),
    ...(grants.email != null ? { email: grants.email } : {}),
    ...(grants.posture ? { posture: grants.posture } : {}),
    // [Ruling of record 6355206139] The population stamp the resolver made, so
    // the context is floored at the OWD seam as enforcement is.
    ...(grants.audience ? { audience: grants.audience } : {}),
    // [ADR-0151 D3] An AI service account resolves as the agent it is: its
    // own grants under the agent ceiling, with no one it acts for.
    ...(grants.principalKind ? { principalKind: grants.principalKind } : {}),
  };
}

/** Options of {@link resolveUserSecurityContext}. */
export interface ResolveUserSecurityContextOptions {
  /**
   * The organization the user is resolved IN: a stored grant applies only
   * while its organization is the active tenant
   * ({@link ResolveUserAuthzGrantsOptions.tenantId}). Omitted, the user has no
   * active organization.
   */
  tenantId?: string;
  /**
   * Resolve the user in `tenantId` only while a current membership backs it
   * ({@link vetOrganizationClaim}, the one membership rule): once none does,
   * the user is resolved with NO active organization, as the session arm of
   * `resolveAuthzContext` resolves a session whose organization claim its
   * membership no longer backs. Off by default: a caller that vets the
   * organization itself (the permission explainer, the delegator readers)
   * passes the organization it already vetted.
   */
  vetMembership?: boolean;
  /** Clock injection for grant validity windows (tests). */
  nowMs?: number;
}

/**
 * The non-system evaluation context of `userId` in `tenantId`, resolved through
 * {@link resolveUserAuthzGrants} as enforcement resolves it. A store fault
 * rejects; it is never read as a user who holds nothing.
 */
export async function resolveUserSecurityContext(
  ql: any,
  userId: string,
  opts: ResolveUserSecurityContextOptions = {},
): Promise<Record<string, any>> {
  let tenantId = opts.tenantId || undefined;
  const nowMs = opts.nowMs;
  const read = (tenant: string | undefined) => resolveUserAuthzGrants(ql, userId, {
    ...(tenant ? { tenantId: tenant } : {}),
    ...(nowMs !== undefined ? { nowMs } : {}),
  });
  let grants = await read(tenantId);
  if (opts.vetMembership && tenantId && vetOrganizationClaim(tenantId, grants.accessible_org_ids) === undefined) {
    tenantId = undefined;
    grants = await read(undefined);
  }
  return {
    ...contextOfUserGrants(userId, grants),
    ...(tenantId ? { tenantId } : {}),
    isSystem: false,
  };
}

/**
 * {@link resolveUserSecurityContext} for a user who must be FOUND: `null` when
 * no `sys_user` row carries `userId` (or no engine can read one), the context
 * otherwise, whatever it holds. A user who is found but holds nothing in
 * `tenantId` (removed from the organization, or every grant gone) is a context
 * that holds nothing, never `null`. A read that fails rejects; it is never
 * read as a user who is not there.
 */
export async function resolveFoundUserSecurityContext(
  ql: any,
  userId: string,
  opts: ResolveUserSecurityContextOptions = {},
): Promise<Record<string, any> | null> {
  if (!ql || typeof ql.find !== 'function') return null;
  let rows: any = await ql.find('sys_user', {
    where: { id: userId },
    fields: ['id'],
    limit: 1,
    context: { isSystem: true },
  });
  if (rows && !Array.isArray(rows) && Array.isArray(rows.value)) rows = rows.value;
  if (!Array.isArray(rows) || rows.length === 0) return null;
  return resolveUserSecurityContext(ql, userId, opts);
}
