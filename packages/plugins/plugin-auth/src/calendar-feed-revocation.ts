// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A reset of an account's password, its directory's deactivation, or the
 * deletion of an SSO provider that leaves it no way to sign in, ends the
 * account's calendar links.
 *
 * A calendar link (`sys_calendar_feed`) reads a calendar view as its owner,
 * with no sign-in, for as long as it exists: a standing way in, revoked as an
 * API key is revoked. So every reset that ends the account's API keys ends its
 * links too: the self-service reset (`password-reset-ends-added-access.ts`),
 * the administrator's forced reset with its revocation switch on, and the
 * operator's reset (`forced-reset-revocation.ts`). A link is DELETED, in every
 * organization the account belongs to: the token is never stored, so there is
 * nothing to restore, and the owner makes a new link from the view.
 *
 * A directory deactivation (SCIM `active: false`, or SCIM `DELETE /Users/{id}`)
 * ends them too, beside the account's API keys
 * (`scim-deactivation-key-revocation.ts`): the ban it writes is the directory's
 * to lift, and a link does not ride it, so a re-activation restores none
 * ({@link endCalendarFeedsAtDirectoryDeactivation}).
 *
 * A deleted SSO provider ends the links of every user it leaves with no way to
 * sign in, in the step that suspends the user's API keys
 * (`sso-provider-lifecycle.ts` `suspendStrandedUsers`). A user with a password
 * or another linked provider keeps both. One who can still sign in by a texted
 * code or an emailed link (`unlinked-sign-in.ts`) keeps the links, which could
 * not be restored, while the keys, which can, are suspended.
 *
 * The end of an organization membership (a removal, or the person leaving)
 * ends the links made in that organization, and no other
 * (`membership-ended-access-revocation.ts`): the person's links in their other
 * organizations stay.
 *
 * A password change keeps them, as it keeps the account's keys, and so does an
 * administrator's ban, while which the feed door refuses them.
 *
 * Each pass deletes what the read answered; a link a pass deleted that the next
 * read still answers was not deleted, which is a failure, never a loop. A
 * deployment that does not hold the object, or whose database never created
 * its table, holds no link.
 */

import { isMissingTableError, isObjectAbsentError } from '@objectstack/types';
import { authSystemWriteContext } from './auth-actor-attribution.js';

/** The object a calendar link is a row of (`@objectstack/platform-objects`). */
export const CALENDAR_FEED_REVOKE_OBJECT = 'sys_calendar_feed';

/** How many links one read asks for; the read repeats until none is left. */
const CALENDAR_FEED_PAGE = 500;

const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] } as const;

/** The slice of the data engine the links are read and deleted through. */
export interface CalendarFeedRevokeStore {
  find(object: string, query?: unknown, opts?: unknown): Promise<unknown>;
  delete?(object: string, options?: unknown): Promise<unknown>;
}

function rowsOf(result: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(result)) return result as Array<Record<string, unknown>>;
  const value = (result as { value?: unknown } | null)?.value;
  if (Array.isArray(value)) return value as Array<Record<string, unknown>>;
  const records = (result as { records?: unknown } | null)?.records;
  return Array.isArray(records) ? (records as Array<Record<string, unknown>>) : [];
}

async function linksOf(engine: CalendarFeedRevokeStore, userId: string, organizationId: string | undefined): Promise<string[]> {
  try {
    const rows = rowsOf(await engine.find(
      CALENDAR_FEED_REVOKE_OBJECT,
      {
        where: { user_id: userId, ...(organizationId === undefined ? {} : { organization_id: organizationId }) },
        fields: ['id'],
        limit: CALENDAR_FEED_PAGE,
      },
      { context: SYSTEM_CTX },
    ));
    return rows.map((row) => row.id).filter((id): id is string => typeof id === 'string' && id.length > 0);
  } catch (error) {
    if (isObjectAbsentError(error, CALENDAR_FEED_REVOKE_OBJECT) || isMissingTableError(error, CALENDAR_FEED_REVOKE_OBJECT)) return [];
    throw error;
  }
}

/**
 * Delete every calendar link `userId` owns, or only those made in
 * `organizationId` when it is given, answering how many were deleted.
 * No engine, no link to end. A link is counted (`onDeleted`) once a later read
 * no longer answers it, so a link a delete hook kept is never counted. Throws
 * when a read or a delete fails, or a link survives its delete; the links
 * deleted before that are gone all the same, and counted. `writeContext` is
 * the context each delete is written under (the system's own by default).
 */
export async function endCalendarFeeds(
  engine: CalendarFeedRevokeStore | undefined,
  userId: string,
  onDeleted: () => void = () => undefined,
  writeContext: unknown = SYSTEM_CTX,
  organizationId?: string,
): Promise<number> {
  if (!engine) return 0;
  let deleted = 0;
  let pending = new Set<string>();
  for (;;) {
    const ids = await linksOf(engine, userId, organizationId);
    const survivor = ids.find((id) => pending.has(id));
    for (const id of pending) {
      if (ids.includes(id)) continue;
      deleted += 1;
      onDeleted();
    }
    if (survivor) throw new Error(`calendar link ${survivor} still reads after it was deleted`);
    if (ids.length === 0) return deleted;
    if (typeof engine.delete !== 'function') throw new Error(`the data engine cannot delete ${CALENDAR_FEED_REVOKE_OBJECT} rows`);
    pending = new Set<string>();
    for (const id of ids) {
      await engine.delete(CALENDAR_FEED_REVOKE_OBJECT, { where: { id }, context: writeContext });
      pending.add(id);
    }
  }
}

/**
 * The directory deactivation's arm (`AuthManager#reconcileScimUserLifecycle`):
 * delete every calendar link the deactivated user owns, each delete attributed
 * as every identity write of a SCIM request is (`authSystemWriteContext`: the
 * SCIM connection as a service principal). It never fails the deprovision, as
 * the deactivation's other arms do not: links that could not be ended are
 * logged once at `error` with the remedy, and the next SCIM write that leaves
 * the user inactive runs it again.
 */
export async function endCalendarFeedsAtDirectoryDeactivation(
  engine: CalendarFeedRevokeStore,
  userId: string,
  logger?: {
    error?: (msg: string, error?: Error, meta?: Record<string, any>) => void;
    warn: (msg: string, meta?: Record<string, any>) => void;
  },
): Promise<void> {
  let deleted = 0;
  try {
    await endCalendarFeeds(engine, userId, () => { deleted += 1; }, await authSystemWriteContext());
  } catch (error) {
    const message =
      `[auth] SCIM deactivation of user '${userId}': calendar link deletion INCOMPLETE — ${deleted} link(s) deleted, `
      + 'then a read or a delete did not land. The account is disabled and the SCIM request succeeds, so nothing looks '
      + 'wrong, but a link that was not deleted serves again if the directory re-activates the user. Remedy: delete the '
      + `user's remaining links (${CALENDAR_FEED_REVOKE_OBJECT} rows of user_id '${userId}') in the system context, and `
      + `check delete access on ${CALENDAR_FEED_REVOKE_OBJECT}; the next SCIM write that leaves the user inactive runs `
      + 'this again.';
    const meta = { object: CALENDAR_FEED_REVOKE_OBJECT, deleted, error: String((error as Error)?.message ?? error) };
    if (typeof logger?.error === 'function') logger.error(message, undefined, meta);
    else if (logger) logger.warn(message, meta);
    else console.error(message, meta);
  }
}
