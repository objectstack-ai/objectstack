// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Whether this environment is known to have one organization (objectstack#43413).
 *
 * A permission set belongs to the whole environment (ADR-0131 D6); the people
 * the server counts for it (`_holderCount`, `_directHolderCount`) are the
 * active organization's. With one organization the two are the same. With
 * several they are not, so the page then says which organization it counted,
 * and what a holder in another one does to a delete.
 *
 * The answer is the served `features.multiOrgEnabled`, which the server derives
 * from the tenancy posture in force: a fact about the deployment, never about
 * another organization's people. ⛔ Nothing here may read, or be worded by,
 * whether anyone elsewhere holds a set: this administrator may not see that.
 *
 * `false` until the server has answered, and when it did not: the scoped words
 * are true with one organization too, and "nobody uses it" is not true with two.
 */

import * as React from 'react';
import { useAuth } from '@object-ui/auth';
import { useServedFeatures } from '../../../hooks/useOrgMenuPosture.js';

export function useOneOrganization(): boolean {
  const { isAuthEnabled } = useAuth();
  const features = useServedFeatures();
  // A host without sign-in has no organizations to tell apart.
  return !isAuthEnabled || features?.multiOrgEnabled === false;
}

/**
 * The organizations this session may remove an assignment from, or `null` when
 * the organization of a row says nothing about it (objectstack#43763).
 *
 * A platform operator reads the assignments of every organization, and the
 * server still refuses their delete outside the ones a write reaches: under the
 * `isolated` posture the active organization, under `group` every organization
 * the person belongs to (ADR-0105 D2). `null` under `single`, where no wall
 * stands, and while the posture or the active organization is not known: the
 * page then claims nothing, and the server answers each delete, as it does for
 * every row in any case.
 */
export function useWritableOrganizations(): readonly string[] | null {
  const { activeOrganization, organizations } = useAuth();
  const features = useServedFeatures();
  const active = activeOrganization?.id;
  const posture = features?.tenancyPosture;
  return React.useMemo(() => {
    if (!active) return null;
    if (posture === 'isolated') return [active];
    return posture === 'group' ? [...new Set([active, ...(organizations ?? []).map((o) => o.id)])] : null;
  }, [active, posture, organizations]);
}
