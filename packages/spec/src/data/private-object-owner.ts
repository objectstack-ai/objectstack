// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A private object needs an owner the platform can read.
 *
 * `sharingModel: 'private'` means "the owner, plus explicit shares". The owner
 * of an `ownership: 'user'` record is `owner_id`. The owner of an
 * `ownership: 'business_unit'` record is the unit `owning_business_unit_id`
 * names (ADR-0117 D1), which is not an owner the platform can read yet. Until
 * it is, a save to the live object or a publish refuses the pair
 * (`security-private-no-readable-owner`, `@objectstack/lint`), and a body
 * already stored or installed is loaded with a finding
 * (`@objectstack/plugin-sharing`), per ADR-0087's "writes stay gated; reads
 * diagnose, never drop".
 *
 * The one spelling of the test, read by both. When the platform writes the
 * owning unit on the record and reads it, this module goes, and the rule and
 * the finding with it.
 *
 * ⛔ `ownership: 'org'` and `'none'` are not judged here: they declare a record
 * with no owner at all, which is a different statement from naming one.
 */

import { isPlatformObjectSchema } from './field-customization';

/** The sharing models that do not read a record's owner to decide who reads it. */
const MODELS_OPEN_TO_READ: ReadonlySet<unknown> = new Set(['public_read', 'public_read_write', 'controlled_by_parent']);

/**
 * Is `object` private, and owned by a business unit? `private` is read as the
 * runtime reads it: declared, or resolved to because the object declares no
 * model and is not a platform object (ADR-0090 D1), or because the value is
 * not one of the four. Tolerant of an unparsed definition.
 */
export function isPrivateObjectWithoutReadableOwner(object: unknown): boolean {
  if (typeof object !== 'object' || object === null || Array.isArray(object)) return false;
  const def = object as Record<string, unknown>;
  if (def.ownership !== 'business_unit') return false;
  if (def.sharingModel === undefined || def.sharingModel === null) return !isPlatformObjectSchema(def);
  return !MODELS_OPEN_TO_READ.has(def.sharingModel);
}

/**
 * What an author writes instead, as one sentence: the fix line of the refusal
 * and the last sentence of the load finding.
 */
export const PRIVATE_OBJECT_OWNER_WAY_OUT =
  "Declare ownership: 'user' to keep the object private to each record's owner, or a sharingModel that does not " +
  "read an owner: 'public_read', 'public_read_write' or 'controlled_by_parent' (master-detail children)";
