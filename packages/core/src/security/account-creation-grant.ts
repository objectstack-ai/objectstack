// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The mark an account-creation route puts on the write that gives the NEW user
 * a permission set.
 *
 * ## Why a mark
 *
 * A permission set granted to a person directly is an exception, so
 * plugin-security refuses a non-system `sys_user_permission_set` write that
 * has no end date or no reason. Create User and Add SSO users write the same
 * row under the administrator's own context, so that the authority, set-name
 * and membership checks judge it. There the set is the access the account
 * starts with, not an exception, and neither route asks for an end date or a
 * reason. The mark tells the two apart. It exempts from those two
 * requirements and from nothing else.
 *
 * ## Why it names the user
 *
 * The mark rides every context derived from the marked one by a spread, a
 * hook's `ctx.api` included. Its value is therefore the created user's id, and
 * it speaks only for a row held by that user: a grant to anyone else, written
 * by a hook the marked write set off, is judged as any other.
 *
 * ## Why a symbol, and why it is not an `ExecutionContext` field
 *
 * No request body, query string, stored row or flow definition can spell a
 * symbol, so no caller can set it: it is not an authorable key and is in no
 * schema. `Symbol.for` rather than a module-local `Symbol()`, because this
 * package ships an ESM and a CJS build and a process may load both. Being
 * undeclared, it does not survive `ExecutionContextSchema.parse`.
 *
 * ⛔ Set it only where a server route has just created the user it names.
 */

/** The context key of the mark. See the module header. */
export const ACCOUNT_CREATION_GRANT: unique symbol = Symbol.for('objectstack.core.accountCreationGrant');

/** `context` with the mark naming `userId` added — a fresh object; `context` is not changed. */
export function markAccountCreationGrant<T extends object>(
  context: T,
  userId: string,
): T & { [ACCOUNT_CREATION_GRANT]: string } {
  return { ...context, [ACCOUNT_CREATION_GRANT]: userId };
}

/** Does `context` carry the mark for `userId`? `false` for every other context and every other user. */
export function isAccountCreationGrantFor(context: unknown, userId: unknown): boolean {
  if (context === null || typeof context !== 'object') return false;
  if (typeof userId !== 'string' || userId === '') return false;
  return (context as { [ACCOUNT_CREATION_GRANT]?: unknown })[ACCOUNT_CREATION_GRANT] === userId;
}
