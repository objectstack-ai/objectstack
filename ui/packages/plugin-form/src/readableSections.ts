/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Which sections of a tabbed or wizard form have no tab and no step for this
 * reader (objectstack#46938).
 *
 * A field the reader may not use does not exist for them (ADR-0106 D1, D8), so a
 * section made only of such fields is not theirs either. The sectioned simple
 * form drops its heading; a tab or a step that stayed would be an empty one.
 *
 * A section that is empty for another reason stays, because its author has to
 * see it: no entries at all (a closing review step is authored that way), or an
 * entry naming a field that does not exist. `servedFieldTest` tells a refused
 * name from a wrong one by who reads (objectstack#44800), so one wrong name
 * keeps the section for a reader who is served the whole definition. A `group`
 * that resolved to nothing is told apart the same way.
 */

import { servedFieldTest, type ServedFieldsPrincipal } from '@object-ui/core';
import type { FormField, ObjectFormSection } from '@object-ui/types';
import { findCustomFieldMember } from './customFieldsMerge';
import { sectionEntryName } from './sectionFields';
import type { UnresolvedGroupHandoff } from './sectionGroups';
import { isInlineFieldDef } from './submitTarget';

export interface ReadableSectionOptions {
  objectName: string;
  /** The object definition served to this reader; `null` until it has loaded. */
  objectSchema: { fields?: unknown } | null | undefined;
  perms: ServedFieldsPrincipal & { checkField(object: string, field: string, action: 'read'): boolean };
  /** The form's inline members: a name one of them defines needs no served field. */
  customFields?: readonly FormField[] | null;
}

/**
 * The verdict per section: `false` only when it has entries and every one of
 * them is refused to this reader, or when it names a group that reached a reader
 * of a trimmed definition without a field.
 */
export function readableSectionTest({
  objectName,
  objectSchema,
  perms,
  customFields,
}: ReadableSectionOptions): (section: Pick<ObjectFormSection, 'fields'> & UnresolvedGroupHandoff) => boolean {
  const isServed = servedFieldTest(objectSchema, perms);
  const isRefused = (entry: unknown): boolean => {
    const name = sectionEntryName(entry);
    if (name === undefined) return false;
    if (perms.isLoaded && !perms.checkField(objectName, name, 'read')) return true;
    return !isInlineFieldDef(entry) && !findCustomFieldMember(customFields, name) && !isServed(name);
  };
  // No object declares a field without a name, so this asks who reads.
  const isTrimmed = !isServed('');
  return ({ fields, unresolvedGroup }) =>
    fields?.length ? !fields.every(isRefused) : unresolvedGroup === undefined || !isTrimmed;
}
