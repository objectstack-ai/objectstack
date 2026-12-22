// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Who can sign in with no linked account: by a code texted to their own phone,
 * or a sign-in link mailed to their own address.
 *
 * Neither way writes a `sys_account` row, so a read of a user's accounts does
 * not see them. Deleting an SSO provider asks here before it deletes anyone's
 * calendar links (`sso-provider-lifecycle.ts`): a deleted link cannot be
 * restored, so it goes only with a user who has no way left to sign in.
 *
 * Why not the sign-in method floor's predicate (`sign-in-method-floor.ts`):
 * that one asks what the login page offers anyone at all. It counts phone
 * sign-in when only phone plus password works, and does not count the emailed
 * link, which no login page draws. This one asks whether one user can use a
 * way the server serves.
 */

import type { IDataEngine } from '@objectstack/core';
import type { AuthManager } from './auth-manager.js';
import { isPlaceholderEmail } from './placeholder-email.js';

/** Which of the two ways this deployment serves and can deliver. */
export interface UnlinkedSignInWays {
  /** Phone sign-in is on and a texted code can reach a phone. */
  phoneCode: boolean;
  /** The emailed sign-in link is on and mail leaves the deployment. */
  emailLink: boolean;
}

/** {@link UnlinkedSignInWays}, read from the manager when asked: a delivery service is wired, or configured, after boot. */
export function unlinkedSignInWays(
  manager: Pick<AuthManager, 'isPhoneNumberEnabled' | 'isPhoneOtpDeliverable' | 'isMagicLinkEnabled' | 'isEmailDeliveryLive'>,
): UnlinkedSignInWays {
  return {
    phoneCode: manager.isPhoneNumberEnabled() && manager.isPhoneOtpDeliverable(),
    emailLink: manager.isMagicLinkEnabled() && manager.isEmailDeliveryLive(),
  };
}

/** A deployment that serves neither way: every user with no linked account is without a way in. */
export const NO_UNLINKED_SIGN_IN: UnlinkedSignInWays = { phoneCode: false, emailLink: false };

/** How many ids one `$in` read names: below SQLite's legacy 999-parameter bind limit. */
const ID_READ_CHUNK = 500;

/**
 * Those of `userIds` who can sign in by one of `ways`: a stored phone number
 * for a texted code, an address of their own (not a placeholder) for the
 * emailed link. The number need not be verified: the code door
 * (`/phone-number/verify`) signs its holder in and marks it verified. Reads nothing when the deployment serves neither. Throws when
 * a read fails. `reader` reads in the system context.
 */
export async function usersWithUnlinkedSignIn(
  reader: IDataEngine,
  userIds: readonly string[],
  ways: UnlinkedSignInWays,
): Promise<Set<string>> {
  const able = new Set<string>();
  if (!ways.phoneCode && !ways.emailLink) return able;
  for (let start = 0; start < userIds.length; start += ID_READ_CHUNK) {
    const rows: unknown = await reader.find('sys_user', {
      where: { id: { $in: userIds.slice(start, start + ID_READ_CHUNK) } },
      fields: ['id', 'email', 'phone_number'],
    } as never);
    for (const row of Array.isArray(rows) ? (rows as Record<string, unknown>[]) : []) {
      const byPhone = ways.phoneCode && Boolean(row.phone_number);
      const byEmail = ways.emailLink && Boolean(row.email) && !isPlaceholderEmail(row.email);
      if (byPhone || byEmail) able.add(String(row.id));
    }
  }
  return able;
}
