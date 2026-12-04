// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ruling of record 7403225870, route A] The owner term a Modify All holder
 * keeps beside an app-authored DELETE row policy.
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
 * What it does NOT carry: someone above the owner by write depth. A Modify All
 * set declares no depth of its own (the spec refuses a `writeScope` beside
 * `modifyAllRecords`), so a holder's depth apart from the bit is `own` unless a
 * second set declares one, and reading that depth's owner set takes the
 * hierarchy resolution that lives behind the sharing service.
 *
 * Asked only where the composition is about to keep the floor beside an
 * authored term for a Modify All holder whose by-id delete the declared write
 * authority answered `allow` (`dropPlatformOwnershipFloor`), which it does only
 * on an object whose delete ownership decides (an owner column, a model that
 * does not open delete, a principal, no on-behalf-of identity). The owner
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
export const MODIFY_ALL_OWNER_DELETE_PREDICATE = `${OWNER_FIELD} == current_user.id`;

/**
 * The name the term compiles under. Not a shipped policy: the floor's
 * provenance test (`isPlatformOwnershipFloorPolicy`) never recognises it, so no
 * floor replacement can take it out of the OR it was added to.
 */
export const MODIFY_ALL_OWNER_DELETE_TERM_NAME = 'platform_modify_all_owner_delete';

/**
 * The owner term for `object`, or `null` where none applies. The caller has
 * already decided the composition keeps the floor beside an authored term for
 * a Modify All holder under an `allow`; this answers only whether the row can
 * name its owner.
 */
export function modifyAllOwnerDeleteTerm(
  object: string,
  schema: unknown,
  objectFields: ReadonlySet<string> | null | undefined,
): RowLevelSecurityPolicy | null {
  // A schema that cannot be read, or a field set that could not be loaded,
  // proves no owner column: no term, the composition as it stood.
  if (!schema || !objectFields || !objectFields.has(OWNER_FIELD)) return null;
  if (isOwnerAnchorUnprovable(schema)) return null;
  return {
    name: MODIFY_ALL_OWNER_DELETE_TERM_NAME,
    object,
    operation: 'delete',
    using: MODIFY_ALL_OWNER_DELETE_PREDICATE,
  } as RowLevelSecurityPolicy;
}
