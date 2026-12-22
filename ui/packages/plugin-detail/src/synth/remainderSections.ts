/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { FIELD_GROUP_SYSTEM_FIELDS } from '@objectstack/spec/browser-safe';
import { deriveFieldGroupDetailEntries, type FieldGroupDetailEntry, type ObjectDefLike } from './buildDefaultPageSchema';

/** What the other sections of a `record:details` block draw, as its author wrote them. */
export interface ClaimedByOtherSections {
  /** The group keys other sections name with `{ group }`, a group hidden on this record included. */
  groups: ReadonlySet<string>;
  /** The field names other sections list. */
  fields: ReadonlySet<string>;
}

/**
 * What the `record:details` section `{ group: '*' }` stands for
 * (objectstack#43131, `@objectstack/spec`'s `SECTION_GROUPS_REMAINDER`): every
 * declared field group no other section names, in declared order and without
 * the fields another section lists, then the fields in no group. A group left
 * with no field is not returned.
 *
 * The groups are {@link deriveFieldGroupDetailEntries}'s, the derivation behind
 * `{ group: KEY }` and the default page, so a group reads the same here as
 * there. That derivation answers `null` when no group applies (the object
 * declares none, or no visible field joins one); the rest is then every
 * visible field but the system ones, the same fields its ungrouped bucket holds.
 *
 * Which of these fields the reader sees is not decided here: `record:details`
 * runs them through the filters of every other section.
 */
export function deriveRemainderEntries(
  def: ObjectDefLike | undefined,
  claimed: ClaimedByOtherSections,
): FieldGroupDetailEntry[] {
  const entries = deriveFieldGroupDetailEntries(def) ?? [{ section: { fields: ungroupedFieldNames(def) } }];
  return entries.flatMap((entry) => {
    if (entry.key !== undefined && claimed.groups.has(entry.key)) return [];
    const fields = (entry.section.fields as Array<string | { name: string }>).filter(
      (field) => !claimed.fields.has(typeof field === 'string' ? field : field.name),
    );
    return fields.length > 0 ? [{ ...entry, section: { ...entry.section, fields } }] : [];
  });
}

/** The visible, non-system fields of an object whose field groups do not apply, in declaration order. */
function ungroupedFieldNames(def: ObjectDefLike | undefined): string[] {
  return Object.entries(def?.fields ?? {})
    .filter(([name, field]) => (field as { hidden?: unknown } | undefined)?.hidden !== true && !FIELD_GROUP_SYSTEM_FIELDS.has(name))
    .map(([name]) => name);
}
