// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A refused organization request leaves the session in the organization it was
 * in.
 *
 * better-auth answers `403 USER_IS_NOT_A_MEMBER_OF_THE_ORGANIZATION` at three
 * doors, and at each it first writes `activeOrganizationId: null` onto the
 * caller's session, whichever organization the request named. So one refused
 * switch, or one refused read of another organization, left a member with no
 * active organization, and their next write was refused for that.
 *
 * The clear is right in one case only: the caller is no longer a member of the
 * organization the session is scoped to. That is asked here, by the read the
 * vendor's own refusal is judged by. The `session.update.before` hook drops the
 * write when the answer keeps the organization; the vendor's refusal follows
 * either way.
 */

/** The doors that clear on refusal. At the two reads, nothing else writes the session's organization. */
const REFUSED_READ_PATHS: ReadonlySet<string> = new Set([
  '/organization/get-organization',
  '/organization/get-full-organization',
]);
const SET_ACTIVE_PATH = '/organization/set-active';

/**
 * Is this write of `activeOrganizationId: null` a refusal's, on a session whose
 * organization its user still belongs to? `ctx` is the endpoint context the
 * hook is handed. A membership read that fails is thrown to the caller: the
 * request answers the fault and the session is not written.
 */
export async function refusalKeepsActiveOrganization(ctx: any): Promise<boolean> {
  // `organizationId: null` is the caller asking for no organization, not a refusal.
  const refusing = REFUSED_READ_PATHS.has(ctx?.path)
    || (ctx?.path === SET_ACTIVE_PATH && ctx.body?.organizationId !== null);
  if (!refusing) return false;
  const session = ctx.context?.session?.session;
  const { userId, activeOrganizationId } = session ?? {};
  if (typeof userId !== 'string' || !userId) return false;
  if (typeof activeOrganizationId !== 'string' || !activeOrganizationId) return false;
  const member = await ctx.context.adapter.findOne({
    model: 'member',
    where: [
      { field: 'userId', value: userId },
      { field: 'organizationId', value: activeOrganizationId },
    ],
  });
  return Boolean(member);
}
