// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D3.1, note of 2026-12-27] A question about a record asked without
 * what the object's default visibility gives the people of its company.
 *
 * The write authority (`ISharingService.checkEdit`) answers `allow` for a
 * colleague where the default lets own company change a record. One reader takes
 * `allow` as more than an edit: the claim of a record without an owner
 * (ADR-0142 D4), which makes the claimant its owner. A default opens update and
 * no change of owner, so the claim is asked with this key set, and rests on the
 * queue, a share or Modify All as before.
 *
 * The key is private to the operation (`operation-private-keys.ts`):
 * plugin-security sets it, plugin-sharing reads it, no client sends it.
 */
export const OWN_COMPANY_DEFAULT_WITHHELD_KEY = '__ownCompanyDefaultWithheld';

/** `context` with the default's own-company answer withheld: a fresh object, the caller's own untouched. */
export function withOwnCompanyDefaultWithheld<T extends object>(context: T): T {
  return { ...context, [OWN_COMPANY_DEFAULT_WITHHELD_KEY]: true };
}

/** Does `context` withhold it? Only the literal `true` does. */
export function ownCompanyDefaultWithheld(context: unknown): boolean {
  return !!context && typeof context === 'object' && (context as Record<string, unknown>)[OWN_COMPANY_DEFAULT_WITHHELD_KEY] === true;
}
