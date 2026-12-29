// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What the security-posture rules say about an object whose records carry no
 * owner the platform can read: `ownership: 'org'` or `'none'` (or the retired
 * `'business_unit'`, still on some stored objects), a managed bucket (`managedBy: 'synced'` and the rest) and
 * `systemFields: false`, none of them with an `owner_id` field of its own.
 * `isPrivateObjectWithoutReadableOwner` (`@objectstack/spec/data`) is the test.
 *
 * `private` means "the owner, plus explicit shares", so on such an object
 * `security-owd-unset` never recommends it, `security-private-no-readable-owner`
 * refuses it, and the rules that describe a private object's readers
 * (`security-private-no-readscope`, `security-synced-private-unreadable`) stay
 * silent: one finding, not two.
 */

import {
  isPrivateObjectWithoutReadableOwner,
  PRIVATE_OBJECT_OWNER_WAY_OUT,
  privateObjectOwnerWayOut,
} from '@objectstack/spec/data';

type AnyRec = Record<string, unknown>;

/**
 * [ADR-0153 D4] The fix-line `security-owd-unset` gives a `synced` object that
 * declares an `owner_id` field of its own. A pull writes its rows with no
 * person owner (attribution is the run, never an owner), so an owner-scoped
 * model hides every row from a member no sharing rule reaches; the
 * recommendation is a model that does not, and members never write the object
 * whatever the model says.
 */
export const SYNCED_OBJECT_WAY_OUT =
  "declare sharingModel: 'public_read' (recommended: a pulled row has no person owner, so on 'private' a " +
  "member reads only the rows a sharing rule grants; members never write a synced object either way), or " +
  "'private' with a sharing rule that grants read";

/** The same for a `synced` object without that field: `private` is not offered. */
export const SYNCED_OBJECT_WITHOUT_OWNER_WAY_OUT =
  "declare sharingModel: 'public_read' (a pulled row has no person owner, and a private object needs one; " +
  'members never write a synced object whatever the model says)';

/**
 * [ADR-0117 D1] The fix-line `security-owd-unset` gives an object whose
 * `ownership` names no person (`org`, `none`, the retired `business_unit`): 'private' is
 * offered only with `ownership: 'user'`.
 */
export const UNIT_OWNED_OBJECT_WAY_OUT =
  "declare sharingModel: 'public_read', 'public_read_write' or 'controlled_by_parent' (master-detail children), or " +
  "sharingModel: 'private' together with ownership: 'user'";

/** The same for an object the platform adds no `owner_id` to, whatever `ownership` says. */
export const MANAGED_OBJECT_WITHOUT_OWNER_WAY_OUT =
  "declare sharingModel: 'public_read', 'public_read_write' or 'controlled_by_parent' (master-detail children), or " +
  "sharingModel: 'private' together with an 'owner_id' field of its own (a lookup to sys_user)";

/**
 * The fix-line `security-owd-unset` gives a synced object, or one whose records
 * would have no owner; `undefined` for every other object, where the rule's own
 * lines apply.
 */
export function owdUnsetWayOutWithoutOwner(obj: AnyRec): string | undefined {
  const ownerless = isPrivateObjectWithoutReadableOwner(obj);
  if (obj.managedBy === 'synced') return ownerless ? SYNCED_OBJECT_WITHOUT_OWNER_WAY_OUT : SYNCED_OBJECT_WAY_OUT;
  if (!ownerless) return undefined;
  return privateObjectOwnerWayOut(obj) === PRIVATE_OBJECT_OWNER_WAY_OUT
    ? UNIT_OWNED_OBJECT_WAY_OUT
    : MANAGED_OBJECT_WITHOUT_OWNER_WAY_OUT;
}

/** The refusal of `private` on an object without a readable owner: one verdict sentence and one fix. */
export function privateWithoutOwnerVerdict(obj: AnyRec): { message: string; hint: string } {
  return {
    message:
      obj.ownership === 'business_unit'
        ? `sharingModel 'private' with ownership 'business_unit': a private object needs an owner the platform ` +
          `can read, and the unit that owns a record is not one`
        : `sharingModel 'private' on an object whose records have no owner: a private object needs an owner the ` +
          `platform can read`,
    hint: privateObjectOwnerWayOut(obj),
  };
}
