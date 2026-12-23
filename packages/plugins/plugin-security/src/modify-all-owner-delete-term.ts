// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ruling of record 7403225870, route A] The owner term a Modify All holder
 * keeps beside an app-authored DELETE row policy, and [ruling of record
 * 7403226966, route B] its twin beside an app-authored UPDATE row policy.
 *
 * Beside an authored delete policy the OR term the platform floor keeps is the
 * creator/owner term (ruling of record 7063130499, A), and its owner half is
 * the one the declared write authority's `allow` speaks for (ruling of record
 * 7288570890, C). For a caller who holds no Modify All on the object that
 * `allow` IS ownership, so it admits the row whole
 * (`security-plugin-rls-filter.ts`, `ownershipAllowAdmitsRow`). For a Modify
 * All holder it is not: the write depth the bit manufactures is `org`, which
 * matches every owned row, and the authority answers its bypass `allow` on the
 * rest, so admitting on it would lift the authored policy for every row, which
 * ADR-0066 ① forbids. Until this module that holder kept the creator half
 * alone, and the owner of a row they did not create was refused a delete a
 * plain owner gets: holding more permission gave less.
 *
 * The ruling: the owner term admits delete for every owner, Modify All holders
 * included, and the bypass stays excluded. So the term handed back here is the
 * record's OWNER, read off the row, `owner_id == current_user.id`, and nothing
 * the bit or the authority's `allow` adds: never a row with no owner (the
 * bypass's own reach, `ISharingService.checkDelete` step 7), never a row of
 * another owner. It joins the OR beside the floor's creator term and the
 * authored terms, so it only ever adds the caller's own rows.
 *
 * Update is the same question (ruling of record 7403226966, B: Modify All
 * takes nothing away from what record access gives beside an authored update
 * policy), and the owner term is its answer for the holder's own rows. What
 * the update `allow` also carries beside ownership, an `edit` share and the
 * record's queue, is NOT handed back for a Modify All holder: the authority's
 * answer for that caller is the bypass, so which basis would have admitted the
 * row without the bit is not readable from it, and that needs a sharing
 * verdict asked without the bypass. A holder's share or queue row stays
 * bounded by the authored policy. On update the term is also the holder's
 * share of the defaulted post-image check (ADR-0058 D4: the `using`
 * composition the row was admitted by). A row the holder OWNS is not held to
 * that check ([#40217], ruling of record 7879726543): record access admits it
 * (`modify-all-holder-record-access.ts`), so the holder may hand it to someone
 * else, as a plain owner may. The term stays in the check for the holder's
 * other rows, one the floor or an authored term admitted.
 *
 * What it does NOT carry: someone above the owner by write depth. A Modify All
 * set declares no depth of its own (the spec refuses a `writeScope` beside
 * `modifyAllRecords`), so a holder's depth apart from the bit is `own` unless a
 * second set declares one, and reading that depth's owner set takes the
 * hierarchy resolution that lives behind the sharing service.
 *
 * Asked only where the composition is about to keep the floor beside an
 * authored term for a Modify All holder whose by-id write the declared write
 * authority answered `allow` (`dropPlatformOwnershipFloor`), which it does only
 * on an object whose write ownership decides (an owner column, a model that
 * does not open the write, a principal, no on-behalf-of identity). The owner
 * column must also be provable from the object's declaration: a federated
 * object whose `owner_id` is only the platform's injected anchor has no owner a
 * row can be matched on (`isOwnerAnchorUnprovable`), so no term is handed back
 * there and the holder keeps the composition as it stood.
 */

import type { RowLevelSecurityPolicy } from '@objectstack/spec/security';
import { isOwnerAnchorUnprovable } from '@objectstack/spec/data';

/** The column the platform stamps a record's owner in. */
const OWNER_FIELD = 'owner_id';

/** The owner half of the creator/owner term, as a row predicate. */
export const MODIFY_ALL_OWNER_PREDICATE = `${OWNER_FIELD} == current_user.id`;

/**
 * The name the term compiles under, per write class. Not a shipped policy: the
 * floor's provenance test (`isPlatformOwnershipFloorPolicy`) never recognises
 * it, so no floor replacement can take it out of the OR it was added to.
 */
export const MODIFY_ALL_OWNER_DELETE_TERM_NAME = 'platform_modify_all_owner_delete';
export const MODIFY_ALL_OWNER_UPDATE_TERM_NAME = 'platform_modify_all_owner_update';

/**
 * The owner term for `object` and the write class `operation`, or `null` where
 * none applies. The caller has already decided the composition keeps the floor
 * beside an authored term for a Modify All holder under an `allow`; this
 * answers only whether the row can name its owner.
 */
export function modifyAllOwnerWriteTerm(
  object: string,
  operation: 'update' | 'delete',
  schema: unknown,
  objectFields: ReadonlySet<string> | null | undefined,
): RowLevelSecurityPolicy | null {
  // A schema that cannot be read, or a field set that could not be loaded,
  // proves no owner column: no term, the composition as it stood.
  if (!schema || !objectFields || !objectFields.has(OWNER_FIELD)) return null;
  if (isOwnerAnchorUnprovable(schema)) return null;
  return {
    name: operation === 'update' ? MODIFY_ALL_OWNER_UPDATE_TERM_NAME : MODIFY_ALL_OWNER_DELETE_TERM_NAME,
    object,
    operation,
    using: MODIFY_ALL_OWNER_PREDICATE,
  } as RowLevelSecurityPolicy;
}
