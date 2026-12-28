// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The mark that says which session admitted the caller of a request, carried
 * on the request's `ExecutionContext` to the hooks of the writes it makes.
 *
 * ## Why a mark
 *
 * A door asks whether the session that admitted its caller still holds in the
 * store (`admitting-session.ts`), from the request in its hands. A write
 * through the generic data path that puts a credential back in force owes the
 * same question, and there the decision is a hook's, which sees no request.
 *
 * ## What it holds
 *
 * The id of the session row and the user the session stands for. ⛔ Never the
 * session's token, a header or a function over them: a context can outlive its
 * request, and nothing on it may let its holder act as the caller.
 *
 * ## Why a symbol, and why it is not an `ExecutionContext` field
 *
 * No request body, query, stored row or flow definition can spell a symbol, so
 * no caller can set it or shed it. `Symbol.for`, so an ESM and a CJS build
 * agree on it. The key is enumerable, because the mark has to ride every spread
 * of the context; JSON and `structuredClone` skip a symbol key all the same,
 * and the two values are not enumerable, so a printed context does not show
 * them. Being undeclared, the mark does not survive
 * `ExecutionContextSchema.parse`: a producer that parses a context carries it
 * across with {@link carryAdmittedSession}, as `ObjectQL.createContext` does.
 *
 * ⛔ Set in one place, `resolveRequestExecutionContext`, for a caller the
 * request's own session admitted. An API key, an OAuth access token and an
 * agent a forward credential carried have no session, and get no mark.
 */

import { AdmittingSessionEndedError } from './admitting-session.js';
import { AuthzStoreUnavailableError } from './authz-store-unavailable.js';

/** The context key of the mark. See the module header. */
export const ADMITTED_SESSION: unique symbol = Symbol.for('objectstack.core.admittedSession');

/** The session that admitted a caller. `sessionId` is absent when the auth service answered the session without its row id. */
export interface AdmittedSession {
  readonly sessionId?: string;
  readonly userId: string;
}

/** `context` marked with the session that admitted its caller — a fresh object; `context` is not changed. */
export function markAdmittedSession<T extends object>(context: T, admitted: AdmittedSession): T {
  const value = Object.freeze(
    Object.defineProperties({}, {
      sessionId: { value: admitted.sessionId, enumerable: false },
      userId: { value: admitted.userId, enumerable: false },
    }),
  );
  return { ...context, [ADMITTED_SESSION]: value };
}

/** The session `context` is marked with, or `undefined` for every other context. */
export function admittedSessionOf(context: unknown): AdmittedSession | undefined {
  if (context === null || typeof context !== 'object') return undefined;
  const mark = (context as { [ADMITTED_SESSION]?: unknown })[ADMITTED_SESSION];
  return mark !== null && typeof mark === 'object' ? (mark as AdmittedSession) : undefined;
}

/** `to` carrying the mark `from` carries: `to` itself when `from` has none. */
export function carryAdmittedSession<T extends object>(from: unknown, to: T): T {
  const admitted = admittedSessionOf(from);
  return admitted ? markAdmittedSession(to, admitted) : to;
}

/** `context` without the mark: itself when it has none. A run parked for a later request does not keep it. */
export function withoutAdmittedSession<T>(context: T): T {
  if (!admittedSessionOf(context)) return context;
  const bare = { ...context };
  delete (bare as { [ADMITTED_SESSION]?: unknown })[ADMITTED_SESSION];
  return bare;
}

/**
 * Resolves while the session that admitted the caller holds in the store, read
 * by its row id. Every way this platform ends a session deletes the row or
 * stamps it with `revoked_at` and a past `expires_at`.
 *
 * `heldElsewhere` is asked when there is no such row: a host can bring an auth
 * instance that keeps its sessions outside `sys_session`. It answers whether
 * that store holds the session, live and of that user.
 *
 *  - It throws {@link AdmittingSessionEndedError} when no store has it, or its
 *    row is stamped ended, has expired or is another user's.
 *  - It throws `AuthzStoreUnavailableError` when a store cannot be read, or the
 *    mark names no session to look for: neither is evidence of a session.
 */
export async function assertAdmittedSessionHolds(
  ql: { find(object: string, options: unknown): Promise<unknown> },
  admitted: AdmittedSession,
  heldElsewhere?: (session: { sessionId: string; userId: string }) => Promise<boolean>,
): Promise<void> {
  const { sessionId, userId } = admitted;
  if (typeof sessionId !== 'string' || sessionId === '') throw new AuthzStoreUnavailableError('sys_session');
  let row: { user_id?: unknown; expires_at?: unknown; revoked_at?: unknown } | undefined;
  try {
    const rows = await ql.find('sys_session', {
      where: { id: sessionId },
      fields: ['id', 'user_id', 'expires_at', 'revoked_at'],
      limit: 1,
      context: { isSystem: true },
    });
    if (!Array.isArray(rows)) throw new TypeError('the read of sys_session answered no rows array');
    row = rows[0];
    if (!row && (await heldElsewhere?.({ sessionId, userId }))) return;
  } catch (cause) {
    throw new AuthzStoreUnavailableError('sys_session', cause);
  }
  const expiresAt = new Date(row?.expires_at as string | number | Date).getTime();
  if (!row || row.user_id !== userId || (row.revoked_at ?? null) !== null || !(expiresAt > Date.now())) {
    throw new AdmittingSessionEndedError();
  }
}
