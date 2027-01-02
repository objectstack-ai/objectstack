// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What a held binding stops (ADR-0166 D8 rule 10).
 *
 * The directory door (`directory-door.ts`) holds the binding of a person their
 * organisation's directory no longer finds: `sys_account.held_at` is set and the
 * row stays. Everything else of the person stays as it is, so the hold stops
 * exactly two things:
 *
 *  - it signs nobody in ({@link refuseHeldSignIn}, in the `validateUserInfo`
 *    gate, which every provider sign-in of a linked account passes before its
 *    session is minted). The refusal tells the person to ask an administrator;
 *  - it does not count as a way in: for the two refusals of a last way in
 *    (a person's own unlink and an administrator's, {@link hasOtherWayIn}) and
 *    for the guard of the last administrator (`last-admin-guard.ts`,
 *    {@link withoutFullyHeld}).
 */

import { SystemObjectName } from '@objectstack/spec/system';
import { linkSourceProviderId } from './implicit-account-linking.js';

const ACCOUNT = SystemObjectName.ACCOUNT;
const SYSTEM = { context: { isSystem: true, positions: [], permissions: [] } } as const;

/** The refusal's code, registered under `@objectstack/plugin-auth` in the error-code ledger. */
export const SIGN_IN_METHOD_HELD = 'SIGN_IN_METHOD_HELD';

export const SIGN_IN_METHOD_HELD_DESCRIPTION =
  'Signing in this way is on hold for this account. Ask an administrator of this system.';

/** The engine surface these reads use. */
export interface HoldReader {
  find(object: string, query?: unknown, options?: unknown): Promise<unknown>;
}

const isHeld = (row: Record<string, unknown>): boolean => row.held_at !== undefined && row.held_at !== null && row.held_at !== '';

async function accounts(engine: HoldReader, where: Record<string, unknown>): Promise<Array<Record<string, unknown>>> {
  const found = await engine.find(ACCOUNT, { where, fields: ['id', 'user_id', 'provider_id', 'held_at'] }, SYSTEM);
  if (!Array.isArray(found)) throw new Error(`[auth] ${ACCOUNT} could not be read`);
  return found as Array<Record<string, unknown>>;
}

/**
 * The refusal of a sign-in through a held binding, `undefined` for every other
 * action. The gate is told the provider and the person, not the binding, so a
 * person with two bindings of one provider is refused while either is held.
 * Throws when the binding cannot be read, which the vendor turns into a refusal.
 */
export async function refuseHeldSignIn(
  data: { user?: Record<string, unknown>; source?: { action?: string } } | undefined,
  engine: HoldReader | undefined,
  logger?: { info?(message: string, meta?: Record<string, unknown>): void },
): Promise<{ error: string; errorDescription: string } | undefined> {
  if (data?.source?.action !== 'sign-in') return undefined;
  const providerId = linkSourceProviderId(data.source);
  const userId = typeof data.user?.id === 'string' ? data.user.id : undefined;
  // A composition without a data engine has no door, and so no hold.
  if (!engine || !providerId || !userId) return undefined;
  const bindings = await accounts(engine, { user_id: userId, provider_id: providerId });
  if (!bindings.some(isHeld)) return undefined;
  logger?.info?.('[auth] sign-in refused: the sign-in method is held', { code: SIGN_IN_METHOD_HELD, providerId, userId });
  return { error: SIGN_IN_METHOD_HELD, errorDescription: SIGN_IN_METHOD_HELD_DESCRIPTION };
}

/** The rows that sign someone in. A held one closes the other bindings of its provider too, as {@link refuseHeldSignIn} does. */
export function waysIn(rows: ReadonlyArray<Record<string, unknown>>): Array<Record<string, unknown>> {
  const method = (row: Record<string, unknown>): string => JSON.stringify([row.user_id, row.provider_id]);
  const closed = new Set(rows.filter(isHeld).map(method));
  return rows.filter((row) => !closed.has(method(row)));
}

/**
 * Whether the person keeps a way in that is not held when the `sys_account` row
 * `removedId` goes. Throws when it cannot be read. A composition without a data
 * engine has no hold, so nothing is refused for one there.
 */
export async function hasOtherWayIn(engine: HoldReader | undefined, userId: string, removedId: string): Promise<boolean> {
  if (!engine) return true;
  return waysIn((await accounts(engine, { user_id: userId })).filter((row) => row.id !== removedId)).length > 0;
}

/** Of these people, the ones who do not have every sign-in method held. One with no method at all is kept: nothing is held. */
export function withoutFullyHeld(userIds: ReadonlySet<string>, accountRows: ReadonlyArray<Record<string, unknown>>): Set<string> {
  const held = new Set(accountRows.filter(isHeld).map((row) => String(row.user_id)));
  const open = new Set(waysIn(accountRows).map((row) => String(row.user_id)));
  return new Set([...userIds].filter((id) => open.has(id) || !held.has(id)));
}
