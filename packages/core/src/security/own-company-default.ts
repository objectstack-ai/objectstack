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
 * A TRANSFER is an update the transfer grant admits (another owner, queue or
 * company), made on a row the person may change. The default is no such right
 * either, so the write is asked with the key set to `'transfer'`: what own
 * company opens to a colleague is withheld, and where the organization has fewer
 * than two companies the default still reads as "everyone", under which
 * `public_read_write` lets a holder of the grant transfer. Reads are untouched.
 *
 * The key is private to the operation (`operation-private-keys.ts`):
 * plugin-security sets it, plugin-sharing reads it, no client sends it.
 */
export const OWN_COMPANY_DEFAULT_WITHHELD_KEY = '__ownCompanyDefaultWithheld';

/** `context` with the default's own-company answer withheld: a fresh object, the caller's own untouched. */
export function withOwnCompanyDefaultWithheld<T extends object>(context: T): T {
  return { ...context, [OWN_COMPANY_DEFAULT_WITHHELD_KEY]: true };
}

/** `context` of a write that changes a record's owner, queue or company: a colleague's own-company answer withheld. */
export function withOwnCompanyDefaultWithheldFromTransfer<T extends object>(context: T): T {
  return { ...context, [OWN_COMPANY_DEFAULT_WITHHELD_KEY]: 'transfer' };
}

/** What `context` withholds: everything (`'all'`), a colleague's write (`'transfer'`), or nothing. */
export function ownCompanyDefaultWithheld(context: unknown): 'all' | 'transfer' | null {
  const value = !!context && typeof context === 'object' ? (context as Record<string, unknown>)[OWN_COMPANY_DEFAULT_WITHHELD_KEY] : undefined;
  return value === true ? 'all' : value === 'transfer' ? 'transfer' : null;
}
