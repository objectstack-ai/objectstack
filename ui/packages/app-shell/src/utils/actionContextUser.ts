/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { AuthUser } from '@object-ui/auth';

/** The identity an action context carries as `user`. */
export interface ActionContextUser {
  id: string;
  name: string;
  email?: string;
  avatar?: string;
}

/** Who acts when no user is signed in. It has no email, so a hole that asks for one is empty. */
const FALLBACK_USER: Readonly<ActionContextUser> = { id: 'current-user', name: 'Demo User' };

/**
 * The ONE projection of the signed-in user onto an action context's `user`
 * key (objectstack#46184), as `actionContextOrg` is for `org`.
 *
 * `@objectstack/spec` declares `${ctx.user.id}` and `${ctx.user.email}` in an
 * action `target` (`ACTION_TARGET_CONTEXT_DESCRIPTIONS`), and the runner fills
 * them from the context its host gives it. Both hosts call this helper, so a
 * member the contract names cannot be missing on one of them:
 *
 * - `hooks/useConsoleActionRuntime.tsx`, the shared runtime;
 * - `views/RecordDetailView.tsx`, the record page's own provider.
 *
 * Identity only. What the user may do (`systemPermissions`, `isPlatformAdmin`)
 * is added by each host, because the hosts differ in when they know it.
 */
export function actionContextUser(
  user: Pick<AuthUser, 'id' | 'name' | 'image'> & { email?: string } | null | undefined,
): ActionContextUser {
  return user
    ? { id: user.id, name: user.name, email: user.email, avatar: user.image }
    : { ...FALLBACK_USER };
}
