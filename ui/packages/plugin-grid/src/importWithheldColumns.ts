/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { suggestColumnMappings, type ColumnSuggestion, type MappableField } from './importParsers';

/** The object's fields, as a schema read answers them. */
export type ObjectFieldMap = Record<string, { label?: string; type?: string } | null | undefined>;

/** Whether a header is a field's own name or label, spelling aside. A shared
 *  word or a synonym is not enough: that is a likeness, not a name. */
function namesOneOf(header: string, fields: MappableField[]): boolean {
  const [{ reason }] = suggestColumnMappings([header], fields);
  return reason === 'exact' || reason === 'normalized';
}

/**
 * {@link suggestColumnMappings} over the fields the wizard offers, where a
 * column that names a field of the object the wizard does NOT offer (one
 * locked for this person, or computed) gets no suggestion. Such a column is
 * that field's, so its values never belong to the offered field that merely
 * resembles it. An offered field of the same name or label wins the column.
 *
 * Without `objectFields` nothing is known to be withheld, and every column is
 * suggested for.
 */
export function suggestOfferedMappings(
  headers: string[],
  offered: MappableField[],
  rows?: string[][],
  objectFields?: ObjectFieldMap | null,
): ColumnSuggestion[] {
  const offeredNames = new Set(offered.map((f) => f.name));
  const withheld = Object.entries(objectFields ?? {})
    .filter(([name]) => !offeredNames.has(name))
    .map(([name, def]) => ({ name, label: def?.label, type: def?.type ?? 'text' }));
  if (withheld.length === 0) return suggestColumnMappings(headers, offered, rows);
  // A blank header resembles no field, and it keeps the column's place, so its
  // inferred type is still answered.
  return suggestColumnMappings(
    headers.map((h) => (namesOneOf(h, withheld) && !namesOneOf(h, offered) ? '' : h)),
    offered,
    rows,
  );
}
