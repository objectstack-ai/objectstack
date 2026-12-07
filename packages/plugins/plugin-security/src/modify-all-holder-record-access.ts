// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40216] What record access gives a Modify All holder beside an app-authored
 * UPDATE row policy: exactly what it gives a member without the bit.
 *
 * Ruling of record 7403226966 (route B) lets the whole update `allow` of the
 * declared write authority (`ISharingService.checkEdit`: the record's owner,
 * someone above the owner by write depth, an `edit` share, the record's queue)
 * admit a row beside an authored update policy. For a Modify All holder that
 * `allow` is the bypass (ADR-0066 ①: the bit does not lift an authored write
 * policy on a business object), so the holder kept the owner term alone
 * (`modify-all-owner-delete-term.ts`), and an `edit` share or the record's
 * queue that admits a plain member admitted no holder: holding more permission
 * gave less.
 *
 * The authority's answer cannot say which basis admitted the row, so it is
 * asked a second time with the bit withheld: the sharing service asks the bit
 * through `ISecurityService.hasWriteBypass` (its step 7, the contract's own
 * wording), and this plugin answers that probe `false` for a context carrying
 * {@link WRITE_BYPASS_WITHHELD_KEY}. The write depth handed over with it is
 * `own`: the `org` the bit manufactures is the bit, and a Modify All set
 * declares no depth of its own (the spec refuses a `writeScope` beside
 * `modifyAllRecords`). So an `allow` to that question is the owner, an `edit`
 * share or the record's queue, and nothing the bit adds: never a row with no
 * owner, never someone above the owner by depth.
 *
 * The key is operation-private (`__`, `@objectstack/core`
 * `operation-private-keys.ts`) and can only NARROW: a context that carries it
 * is answered "no bypass", which is the probe's fail-closed answer already.
 *
 * Asked only for `update` (delete has no share or queue basis, ADR-0111 D3 and
 * ADR-0142 D3, and the owner term already gives the holder its own rows), only
 * for a caller holding the bit on the object, only where the bypass `allow`
 * replaced the floor (`dropPlatformOwnershipFloor`), and only where an
 * authored term stands beside the floor: elsewhere the bypass `allow` admits
 * the row and the answer changes nothing.
 */

/** The operation-private context key that withholds the Modify All bypass from the sharing service's probe. */
export const WRITE_BYPASS_WITHHELD_KEY = '__writeBypassWithheld';

/** The write depth the bypass-withheld question is asked at: the holder's own rows, nothing the bit adds. */
export const WRITE_BYPASS_WITHHELD_SCOPE = 'own';

/** `context` with the Modify All bypass withheld: a fresh object, the caller's own untouched. */
export function withWriteBypassWithheld<T extends Record<string, unknown>>(context: T): T {
  return { ...context, [WRITE_BYPASS_WITHHELD_KEY]: true };
}

/** Does `context` withhold the Modify All bypass? Only the literal `true` does. */
export function writeBypassWithheld(context: unknown): boolean {
  return !!context && typeof context === 'object' && (context as Record<string, unknown>)[WRITE_BYPASS_WITHHELD_KEY] === true;
}
