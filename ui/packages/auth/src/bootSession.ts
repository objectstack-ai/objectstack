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
 *
 * What the wait has found is reported while it goes on (objectstack#48244):
 * `offline` as soon as a try got no answer and the browser says it has no
 * network, both, because either alone is also true of a page that works; and
 * `notAnswering` once the budget is spent. The caller can end a wait between
 * two tries ({@link askBootSessionNow}), which starts a fresh budget.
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

/** Why the page load does not know yet whether the stored session is live. */
export type SessionReadFailure =
  /** The read got no answer, and the browser reports that it has no network. */
  | { kind: 'offline' }
  /** The browser is online, and the server gave no usable answer for `seconds`. */
  | { kind: 'notAnswering'; seconds: number };

/** One boot read's hold on its own wait: see {@link askBootSessionNow}. */
export interface BootSessionWait {
  askNow?: boolean;
  wake?: () => void;
}

/** Ends the wait before the next try; a try that is running is followed by another at once. */
export function askBootSessionNow(wait: BootSessionWait): void {
  wait.askNow = true;
  wait.wake?.();
}

function pause(ms: number, wait: BootSessionWait): Promise<void> {
  if (wait.askNow) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      wait.wake = undefined;
      resolve();
    };
    const timer = setTimeout(done, ms);
    wait.wake = done;
  });
}

const browserIsOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;

export async function readBootSession(
  client: AuthClient,
  isCancelled: () => boolean,
  onUnanswered: (failure: SessionReadFailure | null) => void = () => {},
  wait: BootSessionWait = {},
): ReturnType<AuthClient['getSession']> {
  let startedAt = Date.now();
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
    const offline = browserIsOffline();
    onUnanswered(offline ? { kind: 'offline' } : null);
    const delay = RETRY_DELAYS_MS[Math.min(tries, RETRY_DELAYS_MS.length - 1)];
    const waited = Date.now() - startedAt;
    if (!wait.askNow && waited + delay >= BOOT_SESSION_BUDGET_MS) {
      if (!offline) onUnanswered({ kind: 'notAnswering', seconds: Math.round(waited / 1000) });
      return null;
    }
    await pause(delay, wait);
    if (isCancelled()) return null;
    if (wait.askNow) {
      wait.askNow = false;
      tries = -1;
      startedAt = Date.now();
    }
  }
}
