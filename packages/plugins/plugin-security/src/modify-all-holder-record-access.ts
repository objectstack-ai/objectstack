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
 * share or the record's queue, and nothing the bit adds: never a row no share
 * or queue gives the holder, never someone above the owner by depth. A row
 * with no owner is admitted as for any member: through its queue or an `edit`
 * share, not otherwise. A holder whose other permission set declares a write
 * depth is still asked at `own`: that depth is not read for this question (an
 * under-grant by design, the composition as it stood).
 *
 * On a row a share or the queue admits the holder writes as that member does:
 * the transfer the bit implies does not move the row's owner or queue there, an
 * explicit `allowTransfer` does.
 *
 * On a row the holder OWNS ([#40217], ruling of record 7879726543) the implied
 * transfer does: the holder may hand it to someone else whoever created it.
 * The owner term admits such a row, as before
 * (`modify-all-owner-delete-term.ts`); this answer only takes the defaulted
 * post-image check off it, which refused the hand-over because the new owner
 * is no longer the holder. A declared `check` still bounds the write.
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
 * the row and the answer changes nothing. Not asked for a delegated write
 * (`onBehalfOf`): a holder acting as delegator gains nothing from an `edit`
 * share or the queue here, and the delegated write keeps the composition as it
 * stood (the narrower answer).
 */

import type { RecordDepth } from '@objectstack/spec/contracts';

/** The operation-private context key that withholds the Modify All bypass from the sharing service's probe. */
export const WRITE_BYPASS_WITHHELD_KEY = '__writeBypassWithheld';

/** The write depth the bypass-withheld question is asked at: the holder's own rows, nothing the bit adds. */
export const WRITE_BYPASS_WITHHELD_SCOPE: RecordDepth = Object.freeze({ scope: 'own' });

/** `context` with the Modify All bypass withheld: a fresh object, the caller's own untouched. */
export function withWriteBypassWithheld<T extends Record<string, unknown>>(context: T): T {
  return { ...context, [WRITE_BYPASS_WITHHELD_KEY]: true };
}

/** Does `context` withhold the Modify All bypass? Only the literal `true` does. */
export function writeBypassWithheld(context: unknown): boolean {
  return !!context && typeof context === 'object' && (context as Record<string, unknown>)[WRITE_BYPASS_WITHHELD_KEY] === true;
}
