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

import { useAuth } from '@object-ui/auth';
import { useServedFeatures } from '../../../hooks/useOrgMenuPosture.js';

export function useOneOrganization(): boolean {
  const { isAuthEnabled } = useAuth();
  const features = useServedFeatures();
  // A host without sign-in has no organizations to tell apart.
  return !isAuthEnabled || features?.multiOrgEnabled === false;
}
