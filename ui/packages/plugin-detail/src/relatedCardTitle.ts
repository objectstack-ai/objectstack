/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import * as React from 'react';
import { collectPredicateFieldRefs, declaredNameField, referencedRecordTitle } from '@object-ui/core';
import { useRecordContext } from '@object-ui/react';

/** What {@link relatedCardTitleField} reads off the child object. */
export interface RelatedCardTitleInput {
  /** The child object's definition (its `nameField` and `fields`). */
  childSchema: { fields?: unknown } | null | undefined;
  /** The child's key back to the page's own record. */
  referenceField: string | undefined;
  /** The list's columns as it draws them, in order. */
  columns: readonly string[];
  /** The rows the list has loaded. */
  rows: readonly unknown[];
  /** The title of the record the list hangs under. */
  parentTitle: string | undefined;
}

function plainText(value: unknown): string | undefined {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return undefined;
}

/**
 * Whether the child's declared name field only says which record the list
 * hangs under: it IS the key back to that record, it is a formula that reads
 * that key, or every loaded row carries the parent's title in it (a stored
 * mirror of the parent's name).
 */
export function nameFieldRepeatsParent(input: RelatedCardTitleInput, nameField: string): boolean {
  const { childSchema, referenceField, rows, parentTitle } = input;
  if (referenceField !== undefined && referenceField !== '' && nameField === referenceField) return true;
  const def = (childSchema?.fields as Record<string, { type?: unknown; expression?: unknown }> | undefined)?.[nameField];
  if (def?.type === 'formula' && referenceField) {
    if (collectPredicateFieldRefs([def.expression]).includes(referenceField)) return true;
  }
  const parent = parentTitle?.trim();
  if (!parent) return false;
  let seen = 0;
  for (const row of rows) {
    const text = plainText((row as Record<string, unknown> | null)?.[nameField]);
    if (text === undefined || text === '') continue;
    if (text !== parent) return false;
    seen += 1;
  }
  return seen > 0;
}

/**
 * The field a related list's phone card is titled by in place of the child's
 * declared name field, or `undefined` to keep the name field. The name field
 * stays unless it repeats the parent ({@link nameFieldRepeatsParent}); then
 * the card is titled by the list's first column that is neither the key back
 * to the parent nor the name field itself.
 */
export function relatedCardTitleField(input: RelatedCardTitleInput): string | undefined {
  const declared = declaredNameField(input.childSchema);
  if (typeof declared !== 'string' || declared === '') return undefined;
  if (!nameFieldRepeatsParent(input, declared)) return undefined;
  return input.columns.find((name) => name !== '' && name !== input.referenceField && name !== declared);
}

/**
 * {@link relatedCardTitleField} for the list under the record page's own
 * record: the parent's title is read from the record context.
 */
export function useRelatedCardTitleField(
  childSchema: RelatedCardTitleInput['childSchema'],
  referenceField: string | undefined,
  columnsKey: string,
  rows: readonly unknown[],
): string | undefined {
  const recordContext = useRecordContext();
  const parentTitle = referencedRecordTitle(recordContext?.objectSchema, recordContext?.data);
  return React.useMemo(
    () => relatedCardTitleField({
      childSchema,
      referenceField,
      columns: columnsKey === '' ? [] : columnsKey.split(','),
      rows,
      parentTitle,
    }),
    [childSchema, referenceField, columnsKey, rows, parentTitle],
  );
}
