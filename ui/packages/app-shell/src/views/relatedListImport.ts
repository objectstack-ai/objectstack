/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * What a related list's Import (objectstack#42538) fills in for every row, and
 * whether it can. The wizard itself is `RelatedListImportWizard`; the bridge
 * (`RelatedRecordActionsBridge`) asks here before it offers the button, beside
 * the object-level verdict.
 */

import { getRecordDisplayName, isExpandableFieldType, isMultiValueRelationship, resolveNameField } from '@object-ui/core';
import { createKeepsField } from '@object-ui/plugin-form/core';
import type { ImportFixedValue } from '@object-ui/plugin-grid';

/** One related list's import, as the wizard is opened with it. */
export interface RelatedListImportTarget {
  /** The child object the file's rows are created in. */
  objectName: string;
  /** The link to the parent, first; a record pointer's object name follows it. */
  fixedValues: ImportFixedValue[];
  /** The relationship holds a LIST of parents, which no match key can compare: only new records. */
  insertOnly: boolean;
}

export interface RelatedListImportInput {
  childDef: { fields?: unknown };
  objectName: string;
  relationshipField: string | undefined;
  /** The value the relationship stores for this parent. */
  parentId: string | number | null | undefined;
  /** The object-name half of a record pointer list, as New seeds it. */
  pointerSeed: Record<string, string> | undefined;
  parentDef: { fields?: unknown } | undefined;
  parentRecord: Record<string, unknown> | null | undefined;
  /** The parent record's own id. */
  parentRecordId: string | undefined;
  parentTitle: string | undefined;
  perms: Parameters<typeof createKeepsField>[3];
}

type FieldDef = { type?: unknown; unique?: unknown; displayField?: unknown; referenceVia?: unknown };

const fieldsOf = (def: { fields?: unknown } | undefined): Record<string, FieldDef> => {
  const fields = def?.fields;
  if (Array.isArray(fields)) {
    return Object.fromEntries(fields.filter((f) => typeof f?.name === 'string').map((f) => [f.name, f]));
  }
  return fields && typeof fields === 'object' ? (fields as Record<string, FieldDef>) : {};
};

/** The fields the import door matches a reference cell by on any object, after its id and title. */
const COMMON_NAME_FIELDS = ['name', 'title', 'label', 'full_name', 'email', 'username'] as const;

/**
 * The texts a file may name this parent by: its title, and its value in each
 * field the import door matches a reference by (the relationship's display
 * field, the object's name field, the common name fields, and every unique
 * field, an auto-number included). A cell holding any of them means this
 * parent, also where another record shares the text and the door, asked
 * without the parent, could only answer "ambiguous".
 */
function parentCellTexts(
  relationship: FieldDef | undefined,
  parentDef: { fields?: unknown } | undefined,
  parentRecord: Record<string, unknown> | null | undefined,
): string[] {
  if (!parentRecord) return [];
  const fields = fieldsOf(parentDef);
  const nameField = resolveNameField(parentDef);
  const names = [
    ...(typeof relationship?.displayField === 'string' ? [relationship.displayField] : []),
    ...(nameField ? [nameField] : []),
    ...COMMON_NAME_FIELDS,
    ...Object.keys(fields).filter((f) => {
      const { type, unique } = fields[f] ?? {};
      return unique === undefined ? type === 'autonumber' : unique !== false;
    }),
  ];
  const texts = [getRecordDisplayName(parentDef, parentRecord), ...names.map((f) => parentRecord[f])]
    .filter((v): v is string | number => typeof v === 'string' || typeof v === 'number')
    .map((v) => String(v).trim())
    .filter((v) => v !== '');
  return [...new Set(texts)];
}

/**
 * This related list's import, or `undefined` when an imported row could not be
 * linked to the parent, so Import is not offered:
 *
 *  - no relationship field or no parent value to write;
 *  - a relationship (or a record pointer's object name) a create does not
 *    save, the verdict New is withheld on (`createKeepsField`);
 *  - a record pointer whose list does not say which object it points at;
 *  - a reference field that stores something other than the parent's id
 *    (`relationshipValueField`): the import door resolves a reference cell to
 *    an id, so the list would never show the row.
 */
export function relatedListImportOf({
  childDef, objectName, relationshipField, parentId, pointerSeed, parentDef, parentRecord, parentRecordId, parentTitle, perms,
}: RelatedListImportInput): RelatedListImportTarget | undefined {
  if (!relationshipField || parentId == null || parentId === '') return undefined;
  const relationship = fieldsOf(childDef)[relationshipField];
  const isReference = isExpandableFieldType(relationship);
  if (isReference && parentRecordId != null && String(parentId) !== parentRecordId) return undefined;
  if (!isReference && typeof relationship?.referenceVia === 'string' && relationship.referenceVia !== '' && !pointerSeed) {
    return undefined;
  }
  const paired = Object.entries(pointerSeed ?? {});
  if (![relationshipField, ...paired.map(([field]) => field)].every((f) => createKeepsField(childDef, objectName, f, perms))) {
    return undefined;
  }
  return {
    objectName,
    fixedValues: [
      {
        field: relationshipField,
        value: String(parentId),
        ...(parentTitle ? { label: parentTitle } : {}),
        // A text field stores its cell as written, so there only the stored value names the parent.
        ...(isReference ? { accepts: parentCellTexts(relationship, parentDef, parentRecord) } : {}),
      },
      ...paired.map(([field, value]) => ({ field, value })),
    ],
    insertOnly: isMultiValueRelationship(childDef.fields as Parameters<typeof isMultiValueRelationship>[0], relationshipField),
  };
}
