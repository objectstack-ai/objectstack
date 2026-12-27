// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A private object needs an owner the platform can read.
 *
 * `sharingModel: 'private'` means "the owner, plus explicit shares", and the
 * owner the platform reads is the record's `owner_id`. An object whose records
 * will not carry that column has none:
 *
 *  - `ownership: 'business_unit'` said that a unit owns the record (ADR-0117),
 *    which is not an owner the platform can read. The value is retired, and a
 *    private object that was stored or installed with it still carries it, so
 *    it stays named here;
 *  - `ownership: 'org'` and `'none'` declare a record with no owner;
 *  - a managed bucket (`managedBy: 'synced'` and the rest) and
 *    `systemFields: false` take no `owner_id` from the platform, whatever
 *    `ownership` says.
 *
 * An object that declares an `owner_id` field of its own has the column in the
 * last two cases. A save to the live object or a publish refuses the pair
 * (`security-private-no-readable-owner`, `@objectstack/lint`), and a body
 * already stored or installed is loaded with a finding
 * (`@objectstack/plugin-sharing`), per ADR-0087's "writes stay gated; reads
 * diagnose, never drop". The one spelling of the test, read by both.
 *
 * Platform objects are not asked about a missing owner: the rule is about
 * business objects. Nothing here vouches for a row scope on a platform object.
 */

import { isPlatformObjectSchema } from './field-customization';
import { resolveInjectedSystemColumns } from './injected-system-columns';

/** The sharing models that do not read a record's owner to decide who reads it. */
const MODELS_OPEN_TO_READ: ReadonlySet<unknown> = new Set(['public_read', 'public_read_write', 'controlled_by_parent']);

/** Will a record of the object carry `owner_id`: declared by the author, or added by the platform? */
function hasOwnerColumn(def: Record<string, unknown>): boolean {
  const { fields } = def;
  const declared = Array.isArray(fields)
    ? fields.some((field) => field?.name === 'owner_id')
    : typeof fields === 'object' && fields !== null && Object.prototype.hasOwnProperty.call(fields, 'owner_id');
  return declared || resolveInjectedSystemColumns(def).owner;
}

/**
 * Is `object` private, with no owner the platform can read? `private` is read
 * as the runtime reads it: declared, or resolved to because the object declares
 * no model and is not a platform object (ADR-0090 D1), or because the value is
 * not one of the four. Tolerant of an unparsed definition.
 */
export function isPrivateObjectWithoutReadableOwner(object: unknown): boolean {
  if (typeof object !== 'object' || object === null || Array.isArray(object)) return false;
  const def = object as Record<string, unknown>;
  const platform = isPlatformObjectSchema(def);
  if (def.sharingModel === undefined || def.sharingModel === null ? platform : MODELS_OPEN_TO_READ.has(def.sharingModel)) return false;
  // The owner named is the unit, so an `owner_id` beside it changes nothing.
  if (def.ownership === 'business_unit') return true;
  return !platform && !hasOwnerColumn(def);
}

const MODELS_WITHOUT_AN_OWNER =
  "'public_read' or 'public_read_write' (every member who holds read on the object reads all its records, the stored " +
  "ones too), or 'controlled_by_parent' (master-detail children: whoever reads the master reads them)";

/**
 * What an author writes instead, as one sentence: the fix line of the refusal
 * and the last sentence of the load finding.
 */
export const PRIVATE_OBJECT_OWNER_WAY_OUT =
  "Declare ownership: 'user' to keep the object private to each record's owner (a record already stored has none " +
  `until you assign one), or a sharingModel that does not read an owner: ${MODELS_WITHOUT_AN_OWNER}`;

/**
 * {@link PRIVATE_OBJECT_OWNER_WAY_OUT} for `object`: one that takes no
 * `owner_id` from the platform (a managed bucket, `systemFields: false`) is not
 * told to declare `ownership: 'user'`, which would add none.
 */
export function privateObjectOwnerWayOut(object: unknown): string {
  const def = (typeof object === 'object' && object !== null ? object : {}) as Record<string, unknown>;
  if (resolveInjectedSystemColumns({ ...def, ownership: 'user' }).owner) return PRIVATE_OBJECT_OWNER_WAY_OUT;
  return (
    `Declare a sharingModel that does not read an owner: ${MODELS_WITHOUT_AN_OWNER}. To keep the object private to ` +
    "each record's owner, give it an 'owner_id' field of its own (a lookup to sys_user); a record already stored has " +
    'no owner until you assign one'
  );
}
