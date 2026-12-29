/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The heading of a master-detail form's child collection (objectstack#41075).
 *
 * A collection the parent's field group places (`fieldGroups[].relatedList`,
 * ADR-0035's 2026-11-20 note) is headed with that group's label: the same
 * words the form's section navigation already names its place with
 * (`ObjectForm`'s slot row) and the record page heads its body table with.
 * A collection no group places, or whose group has no label, is headed with
 * the child object's list name, its plural label, as the record page's
 * related list and tab are (`servedObjectPluralLabel`). The fixed 「明细行」 /
 * "Line Items" is left only for a collection nothing names.
 *
 * Order: the collection's authored `title` (a page block entry's `title`;
 * the child FK's `inlineTitle` retired in 19.1 and became the placing group's
 * label), the placing group's label, the child's plural
 * label, the fallback. No new string is read: each step reuses a label the
 * metadata already carries, translated the way its other readers translate it.
 */

import { servedObjectPluralLabel, type ObjectPluralLabelLookup } from '@object-ui/core';
import { formSlotGroup } from './formSlots';

/** `useSafeFieldLabel().sectionLabel`: a field group's label in the session locale. */
export type SectionLabelLookup = (objectName: string, sectionName: string, fallback: string) => string;

export interface CollectionHeadingInput {
  /** The collection's authored title; a non-empty string wins. */
  title?: unknown;
  childObject?: string;
  relationshipField?: string;
  /** The parent object's name, which keys its groups' translations. */
  parentObjectName: string;
  /** The parent object's `fieldGroups`, as served; unknown until its schema lands. */
  parentFieldGroups: unknown;
  /** The child object's served definition, for its list name; absent until it lands. */
  childDef?: { label?: unknown; pluralLabel?: unknown } | null;
  language?: string;
  sectionLabel: SectionLabelLookup;
  objectPluralLabel: ObjectPluralLabelLookup;
  /** The text when nothing names the collection: `form.lineItems.title`. */
  fallback: string;
}

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value : undefined;

export function collectionHeading(input: CollectionHeadingInput): string {
  const authored = text(input.title);
  if (authored) return authored;
  if (input.childObject) {
    const group = formSlotGroup(input.parentFieldGroups, {
      id: '',
      childObject: input.childObject,
      ...(input.relationshipField ? { relationshipField: input.relationshipField } : {}),
    });
    const groupLabel = text(group?.label);
    if (group && groupLabel) {
      const translated = text(input.sectionLabel(input.parentObjectName, group.key, groupLabel));
      if (translated) return translated;
    }
    const plural = text(
      servedObjectPluralLabel(
        { name: input.childObject, label: input.childDef?.label, pluralLabel: input.childDef?.pluralLabel },
        input.language,
        input.objectPluralLabel,
      ),
    );
    if (plural) return plural;
  }
  return input.fallback;
}
