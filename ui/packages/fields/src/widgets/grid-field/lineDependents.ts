/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { resolveDependsOnFields, type DependsOnInput } from '@object-ui/core';
import type { GridColumn } from '../GridField.js';
import { RECORD_BEING_EDITED_KEY, collapseReference, type LookupFilterEntry } from '../lookupRecordReference.js';
import { isEmptyValue, sameValue } from '../pickOverwriteRule.js';

/**
 * The child field's picker keys, carried onto its lookup or person column in
 * memory by `@object-ui/plugin-form`'s column derivation (objectstack#41749,
 * objectstack#45414): the spec's inline column declares none of them. A
 * `{ $record }` entry reads the line being edited, unsaved cells included,
 * where that derivation stamped the column (objectstack#44929); on any other
 * column the picker leaves it out.
 */
type PickerColumn = GridColumn & {
  lookupFilters?: LookupFilterEntry[];
  allowCreate?: boolean;
  dependsOn?: DependsOnInput;
  dependsOnLabels?: Readonly<Record<string, string>>;
  [RECORD_BEING_EDITED_KEY]?: unknown;
};

/** What a cell's picker reads off its field: the column's candidates and its "+ New" follow the declaration, as on the record form. */
export function pickerKeysOf(c: GridColumn) {
  const { lookupFilters, allowCreate, dependsOn, [RECORD_BEING_EDITED_KEY]: stamp } = c as PickerColumn;
  return { lookupFilters, allowCreate, dependsOn, [RECORD_BEING_EDITED_KEY]: stamp };
}

/** The names a waiting picker asks for: a parent's column header, else the label of its field. */
export function dependsOnLabelsOf(c: GridColumn, columns: readonly GridColumn[]): Record<string, string> | undefined {
  const { dependsOn, dependsOnLabels } = c as PickerColumn;
  if (!dependsOn) return undefined;
  const headers = resolveDependsOnFields(dependsOn).flatMap((name) => {
    const label = columns.find((other) => other.name === name)?.label;
    return label ? [[name, label] as const] : [];
  });
  return { ...dependsOnLabels, ...Object.fromEntries(headers) };
}

/**
 * The cells an edit of `line` empties: a lookup or person whose `dependsOn`
 * parent now holds another record, or none, was picked under the old one. The
 * record form's rule: the server checks that the record exists, not that it
 * fits, so the pair is stopped here.
 *
 * - A cell the edit itself wrote stays, its autofilled cells included.
 * - A cell emptied here is a change of its own: one that depends on it goes too.
 * - `keeps` names the cells that are not the person's to change on this line.
 *
 * Every column counts, drawn or not: its value is saved with the line.
 */
export function dependentsEmptied(
  columns: readonly GridColumn[],
  line: Readonly<Record<string, unknown>>,
  patch: Readonly<Record<string, unknown>>,
  keeps: (c: GridColumn) => boolean,
): Record<string, null> {
  const emptied: Record<string, null> = {};
  const moved = new Set(Object.keys(patch).filter((name) => !sameParent(line[name], patch[name])));
  const waiting = columns.filter((c) => (c as PickerColumn).dependsOn && !(c.name in patch) && !isEmptyValue(line[c.name]) && !keeps(c));
  for (let again = moved.size > 0; again;) {
    again = false;
    for (const c of waiting) {
      if (moved.has(c.name) || !resolveDependsOnFields((c as PickerColumn).dependsOn).some((parent) => moved.has(parent))) continue;
      emptied[c.name] = null;
      moved.add(c.name);
      again = true;
    }
  }
  return emptied;
}

/** The same parent: an expanded record is its id, and every empty value is the same. */
function sameParent(a: unknown, b: unknown): boolean {
  return (isEmptyValue(a) && isEmptyValue(b)) || sameValue(collapseReference(a), collapseReference(b));
}
