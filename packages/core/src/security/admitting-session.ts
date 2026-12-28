// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What a door asks before it hands out something that outlives the request: an
 * API key, a link that works without signing in, a password for an account.
 *
 * The caller was admitted when the request arrived. What the door hands out
 * keeps working after the request, so the door asks once more whether the
 * session that admitted the caller holds IN THE STORE:
 *
 *  - {@link admittingSessionAsk} builds the question from the request;
 *  - {@link keepWhileSessionHolds} asks it once the row is written, and takes
 *    the row back when the answer is anything but yes;
 *  - a door whose write cannot be taken back (a password) asks right before it.
 *
 * The read is the auth service's own `getSession`, not the request's
 * session-read carrier (`readRequestSession`), and it is asked with
 * better-auth's `disableCookieCache`, which reads the session row itself.
 */

import type { AuthSessionApi } from '@objectstack/spec/contracts';
import { inProcessSessionReadInput } from '@objectstack/types';

import { ANONYMOUS_DENY_CODE, ANONYMOUS_DENY_STATUS } from './anonymous-deny.js';
import { AuthzStoreUnavailableError } from './authz-store-unavailable.js';

/** The `getSession` input that reads the session row itself. Otherwise as `inProcessSessionReadInput` decides. */
export function storedSessionReadInput<H>(headers: H): { headers: H; query: { disableRefresh?: boolean; disableCookieCache: true } } {
  return { headers, query: { ...inProcessSessionReadInput(headers).query, disableCookieCache: true } };
}

/** Resolves while the session holds; throws {@link AdmittingSessionEndedError} or `AuthzStoreUnavailableError`. */
export type AdmittingSessionAsk = () => Promise<void>;

/** The session that admitted the caller does not hold. Carries the status and code a door answers. */
export class AdmittingSessionEndedError extends Error {
  readonly status = ANONYMOUS_DENY_STATUS;
  readonly code = ANONYMOUS_DENY_CODE;

  constructor() {
    super('Your sign-in is no longer valid, so nothing was handed out. Sign in and try again.');
    this.name = 'AdmittingSessionEndedError';
  }
}

/** By name, not `instanceof`: a host can load two copies of this package. */
export function isAdmittingSessionEndedError(err: unknown): err is AdmittingSessionEndedError {
  return err instanceof Error && err.name === 'AdmittingSessionEndedError';
}

/**
 * The question for one request. For a caller a SESSION admitted only: an API
 * key has no session to ask about.
 *
 *  - It resolves when the store answers a session of `userId` that has not
 *    expired.
 *  - It throws {@link AdmittingSessionEndedError} when the store answers no
 *    session or another user's, or the auth service offers no session read.
 *  - It throws `AuthzStoreUnavailableError` when the read throws: an outage is
 *    no evidence of a session.
 *  - With no auth service registered there is no session store to ask, and it
 *    resolves.
 */
export function admittingSessionAsk(input: {
  authService: { api?: AuthSessionApi; getApi?(): Promise<AuthSessionApi | undefined> } | null | undefined;
  headers: Headers;
  userId: string;
}): AdmittingSessionAsk {
  const { authService, headers, userId } = input;
  return async () => {
    if (authService === undefined || authService === null) return;
    let read: Awaited<ReturnType<NonNullable<AuthSessionApi['getSession']>>> | undefined;
    try {
      const api = authService.api ?? (await authService.getApi?.());
      if (typeof api?.getSession === 'function') {
        read = await api.getSession(storedSessionReadInput(headers));
      }
    } catch (cause) {
      throw new AuthzStoreUnavailableError('sys_session', cause);
    }
    const sessionUserId = read?.session?.userId;
    if (
      typeof userId !== 'string' || (read?.user?.id ?? sessionUserId) !== userId
      || (sessionUserId !== undefined && sessionUserId !== userId)
      || hasExpired(read?.session)
    ) {
      throw new AdmittingSessionEndedError();
    }
  };
}

/**
 * Ask once the row is written. When the session does not hold, or cannot be
 * read, `takeBack` runs before the refusal is thrown; a `takeBack` that fails
 * throws its own error, so the door still hands out nothing.
 */
export async function keepWhileSessionHolds(ask: AdmittingSessionAsk | undefined, takeBack: () => Promise<unknown>): Promise<void> {
  if (!ask) return;
  try {
    await ask();
  } catch (refusal) {
    await takeBack();
    throw refusal;
  }
}

/** A missing or unreadable expiry is left to the read that answered it. */
function hasExpired(session: unknown): boolean {
  const expiresAt = (session as { expiresAt?: unknown } | undefined)?.expiresAt;
  if (expiresAt === undefined || expiresAt === null) return false;
  const at = new Date(expiresAt as string | number | Date).getTime();
  return Number.isFinite(at) && at <= Date.now();
}
