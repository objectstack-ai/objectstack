// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** The user object: a `user` field links to it, and a lookup may. */
const USER_OBJECT = 'sys_user';

/**
 * Whether a field's value can name a person a notification reaches
 * (objectstack#47367): a `user` field, an `email` field (the messaging service
 * finds the user who holds the address), or a reference to `sys_user`. Where
 * the step sends SMS (`sendsSms`), a `phone` field too: that channel texts a
 * number as it stands.
 *
 * `definition` is the served field definition, read for a reference's target.
 * A reference whose target is not known here counts as one, so nothing that may
 * work is left out.
 */
export function namesAPerson(type: string, definition: unknown, sendsSms: boolean): boolean {
  if (type === 'phone') return sendsSms;
  if (type === 'user' || type === 'email') return true;
  if (type !== 'lookup' && type !== 'master_detail') return false;
  const target =
    definition && typeof definition === 'object' ? (definition as { reference?: unknown }).reference : undefined;
  return typeof target !== 'string' || target === '' || target === USER_OBJECT;
}
