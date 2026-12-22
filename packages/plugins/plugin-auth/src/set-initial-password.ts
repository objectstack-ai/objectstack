// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Shared `set-initial-password` handler.
 *
 * better-auth ships a `setPassword` operation that does EXACTLY what we want
 * (require a session, enforce min/max length, link a `credential` account if
 * none exists, refuse if one already does). But it is registered with
 * `createAuthEndpoint({ ... })` — note: NO leading path string — which means
 * better-auth deliberately exposes it as a **server-only** `auth.api.setPassword`
 * call and gives it no HTTP route. Setting a password without proving the old
 * one is privilege-sensitive, so it must not be reachable over the wire by
 * default.
 *
 * To let an SSO-onboarded user set an *initial* local password from the
 * browser, we wrap that server API in our own authenticated HTTP route. This
 * helper is the single source of truth for that route body so the two mount
 * points — the full `AuthPlugin` (host kernel) and the cloud `AuthProxyPlugin`
 * (per-environment runtime) — stay in lockstep instead of hand-copying ~50
 * lines of hash/createAccount logic (the original drift that let #1544 ship a
 * route on one path but not the other).
 */

import { inProcessSessionReadInput, INTERNAL_ERROR_MESSAGE } from '@objectstack/types';
import { devSeedPasswordChoiceRefusal } from './dev-seed-credential.js';
import { readJsonRequestBody } from './request-json-body.js';

/**
 * Minimal shape of the better-auth server API we depend on. `query` carries
 * `disableRefresh` for a cookie request (#22398, see the call below).
 */
export interface SetPasswordCapableApi {
  setPassword(opts: { body: { newPassword: string }; headers: Headers; query?: { disableRefresh: true } }): Promise<unknown>;
}

export interface SetInitialPasswordResult {
  /** HTTP status to return to the caller. */
  status: number;
  /** JSON body; mirrors the `{ success, error: { code, message } }` envelope the client parses. */
  body: { success: boolean; error?: { code: string; message: string } };
}

/**
 * Run set-initial-password against the environment's better-auth API.
 *
 * @param authApi   the better-auth server api (`auth.api`, via `AuthManager.getApi()`)
 * @param request   the raw Web `Request` — its `headers` carry the session
 *                  cookie that better-auth's session middleware reads, and its
 *                  body carries `{ newPassword }`.
 */
export interface SetInitialPasswordOptions {
  /**
   * [#33181] Asked once the body has been read and holds a `newPassword`, and
   * before anything is written: an answer refuses the request with it,
   * `undefined` lets it through. A host twin that passes nothing is
   * unchanged.
   */
  beforeWrite?(): Promise<SetInitialPasswordResult | undefined>;
  /**
   * The mount's logger. A failure that carries no vendor code is answered with
   * the generic internal-error message, and the error itself is handed here,
   * once, at error level. A host twin that passes none answers the same way
   * and logs nothing.
   */
  logger?: { error(message: string, error?: Error): void };
}

export async function runSetInitialPassword(
  authApi: SetPasswordCapableApi,
  request: Request,
  options: SetInitialPasswordOptions = {},
): Promise<SetInitialPasswordResult> {
  // [#24032] A declared-JSON body that does not parse is refused before
  // `setPassword` is reached: it was read as `{}`, which answered
  // "newPassword is required" for a body that carried `newPassword` (see
  // request-json-body.ts). Same status and code as that answer; only the
  // message differs, and a body that parses is read exactly as before.
  const reading = await readJsonRequestBody(request);
  if (!reading.ok) {
    return { status: 400, body: { success: false, error: { code: 'INVALID_REQUEST', message: reading.message } } };
  }
  const parsed: unknown = reading.body;
  const newPassword: unknown = (parsed as { newPassword?: unknown } | null)?.newPassword;
  if (typeof newPassword !== 'string' || newPassword.length === 0) {
    return {
      status: 400,
      body: { success: false, error: { code: 'INVALID_REQUEST', message: 'newPassword is required' } },
    };
  }

  const refused = await options.beforeWrite?.();
  if (refused) return refused;

  // The vendor's `setPassword` carries no path, so the before-hook that holds
  // this rule for the other doors cannot see it (`dev-seed-credential.ts`).
  const seedPassword = devSeedPasswordChoiceRefusal(newPassword);
  if (seedPassword) {
    return { status: 400, body: { success: false, error: { code: seedPassword.code, message: seedPassword.message } } };
  }

  try {
    // better-auth's session middleware reads the session from `headers`;
    // length checks + the "already set" guard happen inside setPassword.
    // [#22398] That read is an in-process session read whose renewed cookie
    // would be staged on a response nobody sends, so it takes the same input
    // a `getSession` reader does: better-auth's `getSessionFromCtx` spreads
    // the call's `query` into the read, and the endpoint declares no query
    // schema that would strip it. A cookie request does not renew here; a
    // bearer-only one does, as before.
    await authApi.setPassword({ body: { newPassword }, ...inProcessSessionReadInput(request.headers) });
    return { status: 200, body: { success: true } };
  } catch (error) {
    return mapSetPasswordError(error, options.logger);
  }
}

/**
 * Map a better-auth `APIError` (better-call: `{ statusCode, status, body: { code, message } }`)
 * onto our response envelope. The client only surfaces `error.message`, but we
 * preserve the status code and code string for parity with the change/reset
 * flows. `PASSWORD_ALREADY_SET` is normalised to 409 so callers can tell
 * "already has a password → use change-password" apart from validation errors.
 *
 * A refusal keeps its own answer: one the vendor classifies (it carries a
 * body code), and one whose status says it is addressed to the caller (4xx).
 * Anything else is an unclassified internal failure: it is answered
 * `INTERNAL_ERROR` in the generic words every route catch in `auth-plugin.ts`
 * uses, and the error is logged once — the thrown error's own text never
 * reaches the caller. The status is read the same way in every case.
 */
function mapSetPasswordError(
  error: unknown,
  logger: SetInitialPasswordOptions['logger'],
): SetInitialPasswordResult {
  const e = error as {
    statusCode?: number;
    status?: number | string;
    body?: { code?: string; message?: string };
    message?: string;
  } | null;

  const vendorCode = e?.body?.code ?? undefined;
  const rawStatus =
    typeof e?.statusCode === 'number' ? e.statusCode : typeof e?.status === 'number' ? e.status : 500;
  if (vendorCode === undefined && !(rawStatus >= 400 && rawStatus <= 499)) {
    logger?.error('[AuthPlugin] set-initial-password failed', error instanceof Error ? error : new Error(String(error)));
    return { status: rawStatus, body: { success: false, error: { code: 'INTERNAL_ERROR', message: INTERNAL_ERROR_MESSAGE } } };
  }

  const code = vendorCode ?? 'INTERNAL_ERROR';
  const message = e?.body?.message ?? e?.message ?? 'set-initial-password failed';
  const status = code === 'PASSWORD_ALREADY_SET' ? 409 : rawStatus;

  return { status, body: { success: false, error: { code, message } } };
}
