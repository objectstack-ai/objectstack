// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An administrator-created user's sign-in phone number: who holds a number,
 * and the write that stores it on a new user.
 *
 * Shared by the two doors that create users for an administrator, create-user
 * (`runAdminCreateUser`) and the identity import's insert (`runAdminImportUsers`).
 *
 * Not through better-auth's create: its phoneNumber plugin's
 * `user.create.before` hook replaces any number not marked verified with null,
 * and marking it verified would record a verification nobody performed. The
 * number is written the way the identity import's upsert writes it (ADR-0092
 * D1, Tier 2: an admin-surface-only identifier): the engine under the system
 * context, which the column's `readonly` admits because it binds only callers,
 * never the system. `phone_number_verified` is not written, so it stays false.
 */

import { authSystemWriteContext } from './auth-actor-attribution.js';

const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] };

/** The engine surface the two functions below read and write through. */
export interface SignInPhoneNumberEngine {
  update(object: string, doc: Record<string, unknown>, opts?: unknown): Promise<unknown>;
  find?(object: string, query?: unknown, opts?: unknown): Promise<unknown>;
}

/**
 * Does another user already sign in with `phoneNumber`? An engine with no read
 * surface answers `false`: nothing can be judged, and nothing is refused.
 */
export async function signInPhoneNumberHeld(engine: SignInPhoneNumberEngine, phoneNumber: string): Promise<boolean> {
  if (!engine.find) return false;
  const holders = await engine.find(
    'sys_user',
    { where: { phone_number: phoneNumber }, fields: ['id'], limit: 1 },
    { context: SYSTEM_CTX },
  );
  return Array.isArray(holders) && holders.length > 0;
}

/**
 * Store `phoneNumber` on the user `userId`, and answer what the row now holds.
 *
 * Throws when the write fails, or when the row does not read the number back;
 * the caller decides what that refuses (inside a unit of work, the account
 * rolls back with it).
 */
export async function storeSignInPhoneNumber(
  engine: SignInPhoneNumberEngine,
  userId: string,
  phoneNumber: string,
): Promise<string> {
  await engine.update('sys_user', { id: userId, phone_number: phoneNumber }, {
    context: { ...SYSTEM_CTX, ...(await authSystemWriteContext()) },
  });
  if (!engine.find) return phoneNumber;
  const rows = await engine.find(
    'sys_user',
    { where: { id: userId }, fields: ['id', 'phone_number'], limit: 1 },
    { context: SYSTEM_CTX },
  );
  const stored = Array.isArray(rows) ? (rows[0] as { phone_number?: unknown } | undefined)?.phone_number : undefined;
  if (stored !== phoneNumber) throw new Error(`the row reads back ${JSON.stringify(stored ?? null)}`);
  return stored;
}
