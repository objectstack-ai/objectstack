// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0090 D10] The delegator an app-authored elevation acts for, resolved
 * for enforcement by the organization wall that elevation meets
 * (`app-automation-organization-wall.ts`).
 *
 * The same resolution as the plain door's (`resolveDelegatorContext`,
 * `explain-engine.ts`), rule for rule:
 *
 * - a delegator no `sys_user` row names is `missing`, and the caller refuses
 *   (fail-closed: the resolver synthesises a baseline for any id);
 * - the delegator's grants are resolved by the one resolver every request
 *   uses (`resolveUserAuthzGrants`), in the organization the operation runs
 *   in, and its membership set is its own, never the caller's;
 * - the context inherits the operation's organization and the caller's
 *   organization peers, as the plain door's does.
 *
 * Two things differ, and only in cost. The grants are asked through the
 * resolver's own cache (`OS_AUTHZ_GRANTS_CACHE_TTL_MS`, off by default),
 * which a grant or membership write retires, rather than on the explainer's
 * ruled force-fresh path; and the explain-only annotations (dropped grants,
 * delegated positions) are not collected. The membership check against the
 * operation's organization (`delegatedOrganizationRefusal`) is the caller's
 * to ask, once per operation, as the plain door asks it.
 *
 * `loadGrants` is how the caller asks the resolver: the wall shares one
 * resolution per user and organization within an operation, so an agent
 * acting for its own user resolves that user once.
 */

import type { resolveUserAuthzGrants } from '@objectstack/core';
import { contextOfUserGrants, readSysUserRow, type DelegatorResolution } from './explain-engine.js';

/** The resolver's envelope for one user. */
export type UserGrants = Awaited<ReturnType<typeof resolveUserAuthzGrants>>;

/** Ask the resolver for `userId`'s grants in `tenantId` (no organization: `undefined`). */
export type UserGrantsLoader = (userId: string, tenantId: string | undefined) => Promise<UserGrants>;

/**
 * The delegator `context` acts on behalf of (`onBehalfOf.userId`), resolved
 * for enforcement: `none` for a context that acts for nobody, `missing` for a
 * delegator no user row names, else the delegator's evaluation context.
 */
export async function resolveDelegatorForEnforcement(
  ql: unknown,
  context: { onBehalfOf?: { userId?: unknown } | null; tenantId?: unknown; org_user_ids?: unknown } | null | undefined,
  loadGrants: UserGrantsLoader,
): Promise<DelegatorResolution> {
  const oboId = context?.onBehalfOf?.userId;
  if (!oboId) return { kind: 'none' };
  const userId = String(oboId);
  let user: any = null;
  try {
    user = await readSysUserRow(ql, userId);
  } catch {
    // A failed read is not absence, and grants no access either: closed.
    user = null;
  }
  if (!user) return { kind: 'missing', userId };
  const liveTenantId = typeof context?.tenantId === 'string' && context.tenantId !== '' ? context.tenantId : undefined;
  const delegator = contextOfUserGrants(userId, await loadGrants(userId, liveTenantId));
  if (context?.tenantId != null) delegator.tenantId = context.tenantId;
  if (context?.org_user_ids != null) delegator.org_user_ids = context.org_user_ids;
  if (user.email != null && user.email !== '') delegator.email = user.email;
  return { kind: 'resolved', context: delegator };
}

/**
 * One resolution per user and organization for one operation: the caller's
 * facts and its delegator's, where both name one user (an agent acting for its
 * own user), are resolved once. A rejection is kept for the operation too, so
 * both askers meet the same failure.
 */
export function operationGrantsMemo(load: UserGrantsLoader): UserGrantsLoader {
  // Made on the first ask: most operations meet no elevation and ask nothing.
  let memo: Map<string, Promise<UserGrants>> | undefined;
  return (userId, tenantId) => {
    memo ??= new Map();
    const key = `${userId}\u0000${tenantId ?? ''}`;
    let hit = memo.get(key);
    if (!hit) {
      hit = load(userId, tenantId);
      memo.set(key, hit);
    }
    return hit;
  };
}
