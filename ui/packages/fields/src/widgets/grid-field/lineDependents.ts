/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { resolveDependsOnFields, type DependsOnInput } from '@object-ui/core';
import type { GridColumn } from '../GridField.js';
import { RECORD_BEING_EDITED_KEY, collapseReference, type LookupFilterEntry } from '../lookupRecordReference.js';
import { isEmptyValue, sameValue } from '../pickOverwriteRule.js';
import { optionsReadOf, valueNoLongerOffered } from './lineOptions.js';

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
 * The cells an edit of `line` empties, by the record form's rules:
 *
 * - a lookup or person whose `dependsOn` parent now holds another record, or
 *   none, was picked under the old one. The server checks that the record
 *   exists, not that it fits, so the pair is stopped here;
 * - an option the line no longer offers, once something its list is chosen by
 *   changed (objectstack#46040). It stays while a parent is empty.
 *
 * A cell the edit itself wrote stays, its autofilled cells included. A cell
 * emptied here is a change of its own: one that depends on it is judged too.
 * `keeps` names the cells that are not the person's to change on this line.
 *
 * Every column counts, drawn or not: its value is saved with the line. The
 * caller adds the dependent fields that have no column.
 */
export function dependentsEmptied(
  columns: readonly GridColumn[],
  line: Readonly<Record<string, unknown>>,
  patch: Readonly<Record<string, unknown>>,
  keeps: (c: GridColumn) => boolean,
  options: {
    /** What an option's condition reads beside the line: the person, the features. */
    readonly scope?: Record<string, unknown>;
    /** The line as the grid's rules read it. */
    readonly ruled?: (line: Record<string, unknown>) => Record<string, unknown>;
  } = {},
): Record<string, unknown> {
  const { scope, ruled = (next) => next } = options;
  const emptied: Record<string, unknown> = {};
  const moved = new Set(Object.keys(patch).filter((name) => !sameParent(line[name], patch[name])));
  if (moved.size === 0) return emptied;
  const waiting = columns.flatMap((c) => {
    const reads = holdsOptions(c) ? optionsReadOf(c) : resolveDependsOnFields((c as PickerColumn).dependsOn);
    return reads.length > 0 && !(c.name in patch) && !isEmptyValue(line[c.name]) && !keeps(c) ? [{ c, reads }] : [];
  });
  for (let again = true; again;) {
    again = false;
    for (const { c, reads } of waiting) {
      if (moved.has(c.name) || !reads.some((name) => moved.has(name))) continue;
      const gone = holdsOptions(c)
        ? valueNoLongerOffered(c, line[c.name], ruled({ ...line, ...patch, ...emptied }), scope)
        : { left: null };
      if (!gone) continue;
      emptied[c.name] = gone.left;
      moved.add(c.name);
      again = true;
    }
  }
  return emptied;
}

const holdsOptions = (c: GridColumn): boolean => c.type === 'select' || c.type === 'multiselect';

/** The same parent: an expanded record is its id, and every empty value is the same. */
function sameParent(a: unknown, b: unknown): boolean {
  return (isEmptyValue(a) && isEmptyValue(b)) || sameValue(collapseReference(a), collapseReference(b));
}
