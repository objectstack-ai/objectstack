/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { suggestColumnMappings, type ColumnSuggestion, type MappableField } from './importParsers';

/** The object's fields, as a schema read answers them. */
export type ObjectFieldMap = Record<string, { label?: string; type?: string } | null | undefined>;

/** How well a header, with the column's own cells, resembles the likeliest of
 *  these fields; 0 when none is a match. One column is asked at a time, since
 *  {@link suggestColumnMappings} gives each field to one column only. */
function likeness(header: string, column: string[][] | undefined, fields: MappableField[]): number {
  return suggestColumnMappings([header], fields, column)[0].score;
}

/**
 * {@link suggestColumnMappings} over the fields the wizard offers, where a
 * column that resembles a field of the object the wizard does NOT offer (one
 * locked for this person, or computed) more than any offered field gets no
 * suggestion. Such a column is that field's, so its values never belong to an
 * offered field that merely shares a word with it. On a tie the offered field
 * keeps the column.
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
    headers.map((header, ci) => {
      const column = rows?.map((row) => [row[ci]]);
      return likeness(header, column, withheld) > likeness(header, column, offered) ? '' : header;
    }),
    offered,
    rows,
  );
}
