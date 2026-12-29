/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * An import whose rows all carry one value the HOST already knows
 * (`ImportWizardProps.fixedValues`, objectstack#42538): a related list imports
 * children of the record it hangs off, so the relationship field is the parent
 * on every row and the file need not name it.
 *
 * The value travels as an ordinary cell. The import door has no key for "this
 * field on every row", and needs none: it judges the cell like any other
 * (field permissions, reference resolution, validations, hooks), so nothing
 * here is trusted UI state.
 *
 * What the door cannot know is that the file's own column disagrees with the
 * host. A cell naming ANOTHER record is a valid cell to the door, which would
 * link the row there. So that row is refused here and left out of the request:
 * it is never re-pointed at the host's record, and never dropped without a
 * word. {@link toFileRows} and {@link refusedRowResults} then put the door's
 * answer back in the file's own row numbers, the refused rows among them.
 */

import type { ImportRowResult } from '@object-ui/types';
import type { SavedMapping } from './savedMapping';

/** One field the import fills with the same value on every row. */
export interface ImportFixedValue {
  /** The target field's API name. */
  field: string;
  /** The value every row is sent with, spelled as a cell (a record's id). */
  value: string;
  /** What the value reads as to a person (the record's title). Left out, the value itself. */
  label?: string;
  /**
   * The other texts a cell of this field may hold and still mean this value,
   * e.g. the names the import door matches the same record by. A cell with any
   * other text refuses its row. A blank cell never does.
   */
  accepts?: readonly string[];
}

/** The code a refused row's result carries. The door never sends it: the row never reached it. */
export const FIXED_VALUE_MISMATCH = 'FIXED_VALUE_MISMATCH';

/** What a fixed value reads as. */
export function fixedValueLabel(fixed: ImportFixedValue): string {
  return fixed.label || fixed.value;
}

/**
 * The cell's text when it names something other than the fixed value, or
 * `undefined` when the row may carry the fixed value: the cell is blank, or it
 * says the same. Compared as the door compares a reference cell, whole and
 * case-sensitive after trimming.
 */
export function conflictingFixedCell(cell: string, fixed: ImportFixedValue): string | undefined {
  const text = cell.trim();
  if (text === '' || text === fixed.value || text === fixed.label) return undefined;
  return fixed.accepts?.includes(text) ? undefined : text;
}

/**
 * The key an update or upsert matches by, inside the fixed values: a stated key
 * with the fixed fields added. ⛔ They never stand in for a key. With none
 * stated the answer is empty and the door refuses the request; the parent alone
 * would match whichever child it has, whoever the row names.
 */
export function joinFixedMatchKey(key: readonly string[], fixedFields: readonly string[]): string[] {
  return key.length === 0 ? [] : [...new Set([...key, ...fixedFields])];
}

/** The key a saved mapping writes by, as the door reads it: empty for a mapping that only inserts. */
export function mappingMatchKey(m: SavedMapping | null): string[] {
  if (m?.mode !== 'update' && m?.mode !== 'upsert') return [];
  return (m.upsertKey ?? []).filter((f) => typeof f === 'string' && f.length > 0);
}

const only = (v: string | string[]): string | undefined =>
  Array.isArray(v) ? (v.length === 1 ? v[0] : undefined) : v;

/** The transforms that hand a record's id through unchanged. */
const ID_KEEPING_TRANSFORMS: ReadonlySet<string> = new Set(['none', 'lookup', 'trim']);

/**
 * The source header a saved mapping reads `field` from, when writing the fixed
 * value under that header puts it in `field` and nowhere else; `undefined`
 * otherwise.
 *
 * The door drops every column a saved mapping does not name, and the wizard
 * may not send a column rename beside one. So a mapping that never targets the
 * field, computes it (`constant`, `map`, `join`, …), or reads the same header
 * for another field as well, cannot carry the fixed value.
 */
export function savedMappingSourceOf(m: SavedMapping, field: string): string | undefined {
  const entries = m.fieldMapping ?? [];
  const writers = entries.filter((e) => (Array.isArray(e.target) ? e.target : [e.target]).includes(field));
  if (writers.length !== 1) return undefined;
  const [writer] = writers;
  const source = only(writer.source);
  if (!source || only(writer.target) === undefined) return undefined;
  if (!ID_KEEPING_TRANSFORMS.has(writer.transform ?? 'none')) return undefined;
  const readers = entries.filter((e) => (Array.isArray(e.source) ? e.source : [e.source]).includes(source));
  return readers.length === 1 ? source : undefined;
}

/** The fixed fields a saved mapping cannot carry ({@link savedMappingSourceOf}); empty when it carries them all. */
export function fixedFieldsNotCarried(m: SavedMapping, fixedValues: readonly ImportFixedValue[]): ImportFixedValue[] {
  return fixedValues.filter((f) => savedMappingSourceOf(m, f.field) === undefined);
}

/**
 * The request's rows: the refused ones left out, and every fixed value written
 * under the key the door reads it from — the field's name on the hand-mapped
 * path, the mapping's source header on the saved-mapping path.
 */
export function withFixedValues(
  rows: ReadonlyArray<Record<string, string>>,
  sentRows: readonly number[],
  cells: Readonly<Record<string, string>>,
): Array<Record<string, string>> {
  return sentRows.map((index) => ({ ...rows[index], ...cells }));
}

/** A row the wizard refused, by its 1-based number in the file. */
export interface RefusedFixedRow {
  row: number;
  field: string;
  message: string;
}

/** The refused rows as the row results the door answers with. */
export function refusedRowResults(refused: readonly RefusedFixedRow[]): ImportRowResult[] {
  return refused.map((r) => ({
    row: r.row, ok: false, action: 'failed', field: r.field, code: FIXED_VALUE_MISMATCH, error: r.message,
  }));
}

/**
 * The door numbers the rows it was sent, from 1. Put its results back on the
 * file's row numbers. A request-level result (row 0) keeps its number.
 *
 * `DUPLICATE_MATCH_KEY` is the one answer whose SENTENCE lists row numbers
 * (every row sharing the key carries the same sentence), so its list is
 * renumbered too.
 */
export function toFileRows(results: readonly ImportRowResult[], sentRows: readonly number[]): ImportRowResult[] {
  const fileRow = (row: number): number => {
    const index = sentRows[row - 1];
    return index === undefined ? row : index + 1;
  };
  const sharing = new Map<string, number[]>();
  for (const r of results) {
    if (r.code !== 'DUPLICATE_MATCH_KEY' || !r.error) continue;
    sharing.set(r.error, [...(sharing.get(r.error) ?? []), r.row]);
  }
  for (const rows of sharing.values()) rows.sort((a, b) => a - b);
  return results.map((r) => {
    const rows = r.error ? sharing.get(r.error) : undefined;
    return {
      ...r,
      row: fileRow(r.row),
      ...(rows ? { error: r.error?.replace(rows.join(', '), rows.map(fileRow).join(', ')) } : {}),
    };
  });
}
