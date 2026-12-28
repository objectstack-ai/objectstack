// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0090 D11] An external member and a record without a person owner.
 *
 * ## The rule
 *
 * An external member reads or writes a record without an owner only by a row
 * rule: a `using` rule, for the object or for `'*'`, in a permission set or a
 * position the member holds. On an object with an owner the member's own rows
 * and the rows shared to it are the other way in; on one without, neither
 * exists, so the row rule is the only one. It is the same on all three sharing
 * models, `private`, `public_read` and `public_read_write`.
 *
 * "Without an owner" is read off the MISSING owner column (`owner_id`), never
 * off the `ownership` word, so a synced object without the column counts and an
 * object that declares `owner_id` by hand does not.
 *
 * Three kinds of object are outside the rule:
 *   - platform objects ({@link isPlatformObjectSchema}: a `sys_` name, or
 *     `isSystem: true`). The rule is about business objects. What an external
 *     member reads of a platform object is what that object and the permission
 *     sets that grant it say; nothing here vouches for a narrower scope on it;
 *   - a `controlled_by_parent` detail, whose rows follow its master, which the
 *     rule does cover;
 *   - an object the deployment lists in `bypassObjects`, which record sharing
 *     answers for before this rule is asked.
 *
 * ## Who asks
 *
 * `plugin-sharing` asks it for the read filter, the bulk write filter and the
 * by-id write verdict; `plugin-security` asks it to stamp a delegated
 * principal's row rules and to explain the answer. Whether a grant speaks is
 * the stamp `external-owd-floor.ts` describes.
 *
 * ## An administrator's all-records access
 *
 * View All (reading only), Modify All and a declared `org` access depth open
 * every record of an object with an owner to an external member, and of one
 * without. On an object without an owner `plugin-security` therefore makes the
 * same stamp for them, and only for what a held permission set DECLARES: a
 * depth no set states opens nothing (`external-owd-grant-stamp.ts` there).
 */

import { isPlatformObjectSchema } from '@objectstack/spec/data';
import { externalGrantSpeaks, isExternalAudienceContext } from './external-owd-floor.js';

const OWNER_COLUMN = 'owner_id';

/**
 * Is `schema` a business object whose records have no person owner? The one
 * test of the rule's subject. An absent schema is not one: nothing is known
 * about its columns.
 */
export function isUnownedBusinessObject(schema: unknown): boolean {
  if (schema === null || typeof schema !== 'object' || isPlatformObjectSchema(schema)) return false;
  const s = schema as { fields?: unknown; sharingModel?: unknown; security?: { sharingModel?: unknown } };
  if ((s.sharingModel ?? s.security?.sharingModel) === 'controlled_by_parent') return false;
  const fields = s.fields;
  return !(fields !== null && typeof fields === 'object' && OWNER_COLUMN in fields);
}

/**
 * Is every row of `object` closed to this principal for `opClass`? True for an
 * external member on an {@link isUnownedBusinessObject} where no grant they
 * hold speaks. Where one does, the object's own model stands, and a row rule
 * bounds the rows as it bounds an ordinary member's.
 */
export function externalNeedsRowRule(
  schema: unknown,
  context: unknown,
  object: string,
  opClass: 'read' | 'write',
): boolean {
  return isExternalAudienceContext(context)
    && isUnownedBusinessObject(schema)
    && !externalGrantSpeaks(context, object, opClass);
}
