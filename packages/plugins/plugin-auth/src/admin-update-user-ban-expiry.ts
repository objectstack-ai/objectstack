// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A ban set through the administrator's general user update is in force for
 * exactly the expiry that write names, and a ban that names no expiry is in
 * force until it is lifted — the rule `applyUserBan` (`user-ban-write.ts`)
 * holds for the dedicated `/admin/ban-user` mount, held here for the other
 * door that writes the ban state, `POST /admin/update-user`.
 *
 * The update names the ban state through `banned` in its `data`, and its
 * expiry through `banExpires`. When it names the ban state and no expiry, the
 * write lands `banExpires: null` — "no expiry" — beside it, the field the
 * ban-user mount always writes. A write that names an expiry keeps it as
 * given, and a write that names neither key is left as it came.
 *
 * The body is completed IN PLACE, before the vendor's handler reads it: a
 * before-hook's returned `{ context: { body } }` is merged by better-auth with
 * a defaults merge that skips `null` values, so a returned body cannot carry
 * the `null` this write needs. The handler runs on the same body object the
 * hook is handed.
 *
 * Pinned in `ban-without-expiry-in-force.test.ts`, beside the ban-user mount's
 * own pins, driven through the real route.
 */

/** The administrator's general user-update door, as better-auth names its path. */
export const ADMIN_UPDATE_USER_PATH = '/admin/update-user';

/**
 * Complete the `data` of an `/admin/update-user` request so a ban it writes
 * carries the expiry it names: `null` when it names none. Changes nothing on
 * any other request.
 */
export function completeAdminUpdateUserBanExpiry(ctx: any): void {
  if (ctx?.path !== ADMIN_UPDATE_USER_PATH) return;
  const data: unknown = ctx?.body?.data;
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return;
  const fields = data as Record<string, unknown>;
  if (fields.banned === undefined) return;
  if (fields.banExpires !== undefined) return;
  fields.banExpires = null;
}
