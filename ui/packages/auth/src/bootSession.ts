/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The page load's session read, asked again while the server starts
 * (objectstack#43338).
 *
 * A stored token is judged only by a server that answers. While it answers 5xx,
 * 408 or 429, or does not answer, the token is neither valid nor refused: this
 * read keeps asking, and its caller keeps the loading state, so nothing is
 * shown as signed in and the sign-in page does not open either.
 *
 * - One try waits {@link SESSION_TRY_TIMEOUT_MS}; the next follows after
 *   {@link RETRY_DELAYS_MS}, the last delay repeating.
 * - No try starts past {@link BOOT_SESSION_BUDGET_MS}: a sleeping environment
 *   has been read to need about 40 s. Past it the answer is `null` with the
 *   token kept, so a reload finds the session once the server is up.
 * - A refusal (any 4xx but 408 and 429) and a 200 that names no user end it at
 *   once, and the refused token goes.
 *
 * With no token stored there is nothing to keep, and the first answer stands.
 */

import { ActiveOrganizationStorage } from './ActiveOrganizationStorage.js';
import { getSessionWithin, sessionReadWasInconclusive, sessionReadWasUnjudged, TokenStorage } from './createAuthClient.js';
import type { AuthClient } from './types.js';

/** How long one session read waits for the server. */
export const SESSION_TRY_TIMEOUT_MS = 10_000;

/** How long the page load keeps starting new tries. */
export const BOOT_SESSION_BUDGET_MS = 60_000;

/** The wait before each retry; the last one repeats. */
const RETRY_DELAYS_MS = [1_000, 2_000, 4_000, 8_000] as const;

/**
 * One session read, given up after {@link SESSION_TRY_TIMEOUT_MS}: no answer in
 * time is a read nobody answered (`sessionReadWasUnjudged`). The reads after
 * the page load use it too, because the provider asks one at a time, and one
 * that never settled would hold back every later one (objectstack#46346).
 */
export async function readSessionInTime(client: AuthClient): ReturnType<AuthClient['getSession']> {
  const bound = new AbortController();
  const timer = setTimeout(() => bound.abort(), SESSION_TRY_TIMEOUT_MS);
  try {
    return await getSessionWithin(client, bound.signal);
  } finally {
    clearTimeout(timer);
  }
}

export async function readBootSession(
  client: AuthClient,
  isCancelled: () => boolean,
): ReturnType<AuthClient['getSession']> {
  const startedAt = Date.now();
  for (let tries = 0; ; tries++) {
    const result = await readSessionInTime(client);
    if (result || isCancelled() || !TokenStorage.get()) return result;
    if (!sessionReadWasUnjudged(client)) {
      // Refused with a status `getSession()` itself does not act on.
      if (sessionReadWasInconclusive(client)) {
        TokenStorage.clear();
        ActiveOrganizationStorage.clear();
      }
      return null;
    }
    const delay = RETRY_DELAYS_MS[Math.min(tries, RETRY_DELAYS_MS.length - 1)];
    if (Date.now() - startedAt + delay >= BOOT_SESSION_BUDGET_MS) return null;
    await new Promise((resolve) => setTimeout(resolve, delay));
    if (isCancelled()) return null;
  }
}
