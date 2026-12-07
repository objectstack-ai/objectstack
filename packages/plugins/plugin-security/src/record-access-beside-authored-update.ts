// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What record access keeps beside an app-authored UPDATE row policy: the two
 * terms an authored update `using` stands beside, one per sharing model, and
 * the one answer the pre-image row gate (`computeLayeredRlsFilter`) and the
 * post-image check (`computeWriteCheckFilter`) both read, so the two cannot
 * disagree about a row.
 *
 * ## The update `allow` (ruling of record 7403226966, route B)
 *
 * On an owned object whose writes the sharing model does not open (`private`,
 * `public_read`), the declared write authority (`ISharingService.checkEdit`)
 * answers an update `allow` for the record's owner, someone above the owner by
 * write depth, an `edit` share and a member of the queue the record sits in.
 * Beside an authored update policy that `allow` admits the row whole, as it
 * does on an object without the rule: an authored policy only adds rows.
 * Before the ruling only the creator half of the platform floor stayed beside
 * the authored term (ruling of record 7063130499, A), so the owner who did not
 * create the row, an `edit`-share holder and a queue member were refused on
 * every row the policy does not admit.
 *
 * The Modify All holder stays out, as on delete (ADR-0066 ①: the bypass does
 * not lift an authored write policy on a business object): for that caller the
 * `allow` is not record access, since the write depth the bit manufactures is
 * `org` and the bypass answers `allow` on every other row. Its composition is
 * the one it had, the floor and the authored terms.
 *
 * ## The open model's edit grant (ruling of record 7403479935, route B)
 *
 * On a `public_read_write` object the sharing model itself says every member
 * edits every row, so the platform floor yields to it (#8023) and the sharing
 * service abstains on the update. That grant is the term beside an authored
 * update policy there: a member's update is admitted exactly as on the same
 * object without the rule, and the rule adds rows. What the model gives a
 * member is what Layer 1 composes for it without the rule, the #7665
 * write-visibility floor: the member's own `select` narrowing, or nothing
 * where none applies. So the term is that narrowing, and a member still
 * writes only what it can read.
 *
 * The grant stands exactly where the floor yielded to the model: the floor was
 * in the caller's update collection (the principal is in the floor's domain),
 * and the caller is not an external principal. For an external every object is
 * owner-only (ruling of record 6355206139), the authored policy is a grant that
 * lifts that floor, and the policy keeps bounding the rows. The
 * floor-in-collection test also keeps `checkAuthoredRowWrite`, which compiles
 * the caller's sets with the floor taken out, asking about the authored terms
 * alone: the open model's grant never answers there as an authored admission.
 *
 * ## The post-image check
 *
 * ADR-0058 D4: an update with no declared `check` is checked against the
 * `using` composition it was admitted by. Where one of the two terms above
 * admits the row, that composition has a term that admits every row, so the
 * stand-in check is inert, as on the object without the rule. A declared
 * `check` still bounds the write (ruling of record 7063130499, A).
 *
 * Delete is not read here, and neither is Layer 0 (the tenant wall).
 */

import type { RowLevelSecurityPolicy } from '@objectstack/spec/security';
import { isExternalAudienceContext } from '@objectstack/core';
import { isPlatformOwnershipFloorPolicy, owdOpenWritesCoversOperation } from './platform-ownership-policies.js';
import { policyDeclaresClause } from './rls-compiler.js';

/**
 * Does the declared write authority's `allow` admit the row whole beside an
 * authored policy of this write class? `delete` since ruling of record
 * 7288570890 (C), `update` since ruling of record 7403226966 (B); never for a
 * Modify All holder (ADR-0066 ①). `allowGiven` is the by-id floor decision,
 * `dropPlatformOwnershipFloor`.
 */
export function writeAllowAdmitsRow(rlsOperation: string, allowGiven: boolean, holdsModifyAll: boolean): boolean {
  return allowGiven && (rlsOperation === 'delete' || rlsOperation === 'update') && !holdsModifyAll;
}

/**
 * Does the `public_read_write` model's edit grant stand beside an authored
 * update policy for this caller? `collected` is the caller's update collection
 * BEFORE the floor yields to the model.
 */
export function openModelEditGrantStands(
  meta: { owdOpensRowWrites?: boolean },
  operation: string,
  collected: readonly RowLevelSecurityPolicy[],
  context: unknown,
): boolean {
  return (
    !!meta.owdOpensRowWrites &&
    owdOpenWritesCoversOperation(operation) &&
    collected.some(isPlatformOwnershipFloorPolicy) &&
    !isExternalAudienceContext(context)
  );
}

/**
 * The update collection with the open model's edit grant beside the authored
 * terms: `authored` (the floor already gone) joined by the caller's read
 * narrowing `readScope`, or empty, a Layer 1 that admits every row, where the
 * caller reads unnarrowed. Asked only where an authored `using` stands.
 */
export function withOpenModelEditGrant(
  authored: RowLevelSecurityPolicy[],
  readScope: readonly RowLevelSecurityPolicy[],
): RowLevelSecurityPolicy[] {
  return readScope.some((p) => policyDeclaresClause(p, 'using')) ? [...authored, ...readScope] : [];
}
