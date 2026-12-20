// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A reset of an account's password ends the account's calendar links.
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
 * A password change keeps them, as it keeps the account's keys.
 *
 * Each pass deletes what the read answered; a link a pass deleted that the next
 * read still answers was not deleted, which is a failure, never a loop. A
 * deployment that does not hold the object, or whose database never created
 * its table, holds no link.
 */

import { isMissingTableError, isObjectAbsentError } from '@objectstack/types';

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

async function linksOf(engine: CalendarFeedRevokeStore, userId: string): Promise<string[]> {
  try {
    const rows = rowsOf(await engine.find(
      CALENDAR_FEED_REVOKE_OBJECT,
      { where: { user_id: userId }, fields: ['id'], limit: CALENDAR_FEED_PAGE },
      { context: SYSTEM_CTX },
    ));
    return rows.map((row) => row.id).filter((id): id is string => typeof id === 'string' && id.length > 0);
  } catch (error) {
    if (isObjectAbsentError(error, CALENDAR_FEED_REVOKE_OBJECT) || isMissingTableError(error, CALENDAR_FEED_REVOKE_OBJECT)) return [];
    throw error;
  }
}

/**
 * Delete every calendar link `userId` owns, answering how many were deleted.
 * No engine, no link to end. A link is counted (`onDeleted`) once a later read
 * no longer answers it, so a link a delete hook kept is never counted. Throws
 * when a read or a delete fails, or a link survives its delete; the links
 * deleted before that are gone all the same, and counted.
 */
export async function endCalendarFeeds(
  engine: CalendarFeedRevokeStore | undefined,
  userId: string,
  onDeleted: () => void = () => undefined,
): Promise<number> {
  if (!engine) return 0;
  let deleted = 0;
  let pending = new Set<string>();
  for (;;) {
    const ids = await linksOf(engine, userId);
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
      await engine.delete(CALENDAR_FEED_REVOKE_OBJECT, { where: { id }, context: SYSTEM_CTX });
      pending.add(id);
    }
  }
}
