// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0105 D4] The sharing layer's side of "a row is judged by the grants held
 * in the row's own organization".
 *
 * plugin-security judges one operation under several sets of grants, one for
 * each group of organizations that share one, and stamps them on the operation's
 * envelope with the access depth each of them has (`@objectstack/core`,
 * `organization-grants.ts`). The sharing scope is composed the same way: once
 * for each stamped envelope, bounded to its organizations.
 */

import {
  anyOrganizationScope,
  ORGANIZATION_FACES_KEY,
  organizationScopeOf,
  stampedOrganizationFacesOf,
} from '@objectstack/core';
import type { ExecutionContext } from '@objectstack/spec/kernel';

type Filter = Record<string, unknown>;

/**
 * `scopeOf` asked under each stamped envelope, OR-ed, each answer bounded to
 * that envelope's organizations. An envelope with no stamp is asked once.
 * `null` is "no restriction", for `scopeOf` and here.
 */
export async function scopeForEachStampedOrganization(
  context: ExecutionContext,
  scopeOf: (context: ExecutionContext) => Promise<unknown | null> | unknown | null,
): Promise<unknown | null> {
  const faces = stampedOrganizationFacesOf(context);
  if (!faces) return scopeOf(context);
  const scopes = [];
  for (const face of faces) {
    scopes.push(organizationScopeOf(face.organizationIds, ((await scopeOf(face.context)) ?? null) as Filter | null));
  }
  // The security layer already holds the operation to these organizations.
  if (scopes.every(({ terms }) => terms.length === 0)) return null;
  return anyOrganizationScope(scopes) ?? { id: '__deny_all__' };
}

/**
 * [ADR-0090 D10] `context` as its delegator's leg of the sharing check: the
 * delegator's identity and the depth plugin-security stashed for it, in every
 * stamped envelope too.
 */
export function delegatorLegOf(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  context: any,
  depth: { of: '__readScope'; from: '__delegatorReadScope' } | { of: '__writeScope'; from: '__delegatorWriteScope' },
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): any {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const legOf = (envelope: any) => ({
    ...envelope,
    userId: context.onBehalfOf.userId,
    onBehalfOf: undefined,
    [depth.of]: envelope?.[depth.from],
  });
  const faces = stampedOrganizationFacesOf(context);
  return {
    ...legOf(context),
    ...(faces ? { [ORGANIZATION_FACES_KEY]: faces.map((face) => ({ ...face, context: legOf(face.context) })) } : {}),
  };
}
